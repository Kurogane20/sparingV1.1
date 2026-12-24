from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, delete
from datetime import datetime, timezone
from app.core.db import get_db
from app.api.deps import SiteScope, get_site_scope, require_roles
from app.models.models import (
    AlertRule, ApiKey, OperationalRule, SensorData, SensorDevice, SensorHealth, Site, SiteMonitoringConfig, ViewerSite,
)
from app.schemas.site import SiteCreate, SiteUpdate, SiteOut, SiteDeviceKeyOut
from app.schemas.sensor_health import SensorConditionsOut, SensorHealthOut
from app.schemas.monitoring import (
    FlowStateRuleOut,
    LowFlowTssRuleOut,
    MonitoringConfigOut,
    MonitoringConfigUpdate,
    MonitoringThresholdOut,
    RapidChangeRuleOut,
)
from app.utils.alert_engine import seed_default_rules
from app.utils.device_secret import generate_device_secret
from app.utils.monitoring_config import ensure_site_monitoring_defaults
from app.utils.sensor_condition import sensor_conditions

router = APIRouter()


async def _get_site(uid: str, db: AsyncSession, scope: SiteScope) -> Site:
    site = (await db.execute(select(Site).where(Site.uid == uid))).scalar_one_or_none()
    if not site:
        raise HTTPException(404, "Not found")
    scope.check(site.id)
    return site


@router.post("")
async def create_site(
    data: SiteCreate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles("admin", "operator")),
):
    exists = await db.execute(select(Site).where(Site.uid==data.uid))
    if exists.scalar_one_or_none():
        raise HTTPException(409, "uid exists")
    s = Site(**data.model_dump(), device_secret=generate_device_secret())
    db.add(s)
    await db.flush()
    if user._role != "admin":
        db.add(ViewerSite(user_id=user.id, site_id=s.id))   # or its maker could not open it
    await seed_default_rules(s.id, db, updated_by_user_id=user.id)
    await ensure_site_monitoring_defaults(db, s.id, updated_by_user_id=user.id)
    await db.commit()
    return {"ok": True, "id": s.id}


def _monitoring_config_out(
    site: Site,
    config: SiteMonitoringConfig,
    rules: list[OperationalRule],
    thresholds: list[AlertRule],
) -> MonitoringConfigOut:
    return MonitoringConfigOut(
        site_uid=site.uid,
        cadence_seconds=config.cadence_seconds,
        stale_after_seconds=config.stale_after_seconds,
        max_chart_points=config.max_chart_points,
        max_range_days=config.max_range_days,
        updated_by_user_id=config.updated_by_user_id,
        rules=[_operational_rule_out(rule) for rule in rules],
        thresholds=[
            MonitoringThresholdOut(
                field=rule.field,
                warning_min=rule.warning_min,
                warning_max=rule.warning_max,
                danger_min=rule.danger_min,
                danger_max=rule.danger_max,
                reference_label=rule.reference_label,
                regulation=rule.regulation,
            )
            for rule in thresholds
        ],
    )


def _operational_rule_out(rule: OperationalRule):
    common = {
        "id": rule.id,
        "field": rule.field,
        "secondary_field": rule.secondary_field,
        "rule_type": rule.rule_type,
        "is_active": rule.is_active,
        "hold_seconds": rule.hold_seconds,
        "cooldown_seconds": rule.cooldown_seconds,
        "updated_by_user_id": rule.updated_by_user_id,
    }
    if rule.rule_type == "rapid_change":
        return RapidChangeRuleOut(
            **common,
            window_seconds=rule.window_seconds,
            min_points=rule.min_points,
            abs_delta=rule.abs_delta,
            percent_delta=rule.percent_delta,
            minimum_baseline=rule.minimum_baseline,
            trigger_mode=rule.trigger_mode,
        )
    if rule.rule_type == "flow_state":
        return FlowStateRuleOut(
            **common,
            no_flow_threshold=rule.no_flow_threshold,
            low_flow_threshold=rule.low_flow_threshold,
            recovery_threshold=rule.recovery_threshold,
        )
    return LowFlowTssRuleOut(**common)


async def _load_monitoring_config(
    site: Site, db: AsyncSession
) -> tuple[SiteMonitoringConfig, list[OperationalRule], list[AlertRule]]:
    config = (
        await db.execute(
            select(SiteMonitoringConfig).where(SiteMonitoringConfig.site_id == site.id)
        )
    ).scalar_one_or_none()
    if not config:
        raise HTTPException(404, "Monitoring config not found")
    rules = (
        await db.execute(
            select(OperationalRule)
            .where(OperationalRule.site_id == site.id)
            .order_by(OperationalRule.field, OperationalRule.rule_type)
        )
    ).scalars().all()
    thresholds = (
        await db.execute(
            select(AlertRule)
            .where(AlertRule.site_id == site.id, AlertRule.is_active == True)
            .order_by(AlertRule.field)
        )
    ).scalars().all()
    return config, rules, thresholds


@router.get("/{uid}/monitoring-config", response_model=MonitoringConfigOut)
async def get_monitoring_config(
    uid: str,
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    site = await _get_site(uid, db, scope)
    config, rules, thresholds = await _load_monitoring_config(site, db)
    return _monitoring_config_out(site, config, rules, thresholds)


@router.put("/{uid}/monitoring-config", response_model=MonitoringConfigOut)
async def update_monitoring_config(
    uid: str,
    data: MonitoringConfigUpdate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_roles("admin", "operator")),
    scope: SiteScope = Depends(get_site_scope),
):
    site = await _get_site(uid, db, scope)
    config = (
        await db.execute(
            select(SiteMonitoringConfig).where(SiteMonitoringConfig.site_id == site.id)
        )
    ).scalar_one_or_none()
    if not config:
        config = await ensure_site_monitoring_defaults(db, site.id, user.id)

    config.cadence_seconds = data.cadence_seconds
    config.stale_after_seconds = data.stale_after_seconds
    config.max_chart_points = data.max_chart_points
    config.max_range_days = data.max_range_days
    config.updated_by_user_id = user.id

    await db.execute(delete(OperationalRule).where(OperationalRule.site_id == site.id))
    for rule in data.rules:
        db.add(
            OperationalRule(
                site_id=site.id,
                updated_by_user_id=user.id,
                **rule.model_dump(),
            )
        )
    await db.commit()
    config, rules, thresholds = await _load_monitoring_config(site, db)
    return _monitoring_config_out(site, config, rules, thresholds)

def _site_out(s: Site) -> SiteOut:
    return SiteOut(id=s.id, uid=s.uid, name=s.name, company_name=s.company_name, lat=s.lat, lon=s.lon,
                   is_active=s.is_active, timezone=s.timezone or 'Asia/Jakarta', last_ingest_at=s.last_ingest_at)


@router.get("", response_model=list[SiteOut])
async def list_sites(db: AsyncSession = Depends(get_db), scope: SiteScope = Depends(get_site_scope)):
    stmt = select(Site).where(scope.only(Site.id))
    res = await db.execute(stmt.order_by(Site.id.desc()))
    return [_site_out(s) for s in res.scalars().all()]

@router.get("/{uid}", response_model=SiteOut)
async def get_site(uid: str, db: AsyncSession = Depends(get_db), scope: SiteScope = Depends(get_site_scope)):
    return _site_out(await _get_site(uid, db, scope))

@router.get("/{uid}/sensor-health", response_model=list[SensorHealthOut])
async def get_sensor_health(uid: str, db: AsyncSession = Depends(get_db),
                            scope: SiteScope = Depends(get_site_scope)):
    s = await _get_site(uid, db, scope)
    rows = (await db.execute(
        select(SensorHealth).where(SensorHealth.site_id == s.id)
    )).scalars().all()
    return [SensorHealthOut(
        field=h.field, status=h.status, anomaly_type=h.anomaly_type,
        reason=h.reason, last_value=h.last_value, updated_at=h.updated_at,
    ) for h in rows]

@router.get("/{uid}/sensor-condition", response_model=SensorConditionsOut)
async def get_sensor_condition(uid: str, db: AsyncSession = Depends(get_db),
                               scope: SiteScope = Depends(get_site_scope)):
    """The condition of each sensor in words, for the dashboard."""
    return await sensor_conditions(db, await _get_site(uid, db, scope), datetime.now(timezone.utc))

@router.patch("/{uid}", dependencies=[Depends(require_roles("admin","operator"))])
async def update_site(uid: str, data: SiteUpdate, db: AsyncSession = Depends(get_db),
                      scope: SiteScope = Depends(get_site_scope)):
    s = await _get_site(uid, db, scope)
    payload = data.model_dump(exclude_unset=True)
    for k, v in payload.items():
        setattr(s, k, v)
    await db.commit()
    return {"ok": True}

@router.delete("/{uid}", dependencies=[Depends(require_roles("admin"))])
async def delete_site(uid: str, db: AsyncSession = Depends(get_db)):
    """Only a site that never got going. Readings are kept for reporting, so a site
    with readings or devices can be made inactive but not deleted."""
    res = await db.execute(select(Site).where(Site.uid==uid))
    s = res.scalar_one_or_none()
    if not s:
        raise HTTPException(404, "Not found")
    for model, reason in ((SensorData, "Site has readings"), (SensorDevice, "Site has devices")):
        if (await db.execute(select(model.id).where(model.site_id == s.id).limit(1))).first():
            raise HTTPException(409, reason)
    for model in (ViewerSite, ApiKey):   # these do not go with the site by themselves
        await db.execute(delete(model).where(model.site_id == s.id))
    await db.delete(s); await db.commit()
    return {"ok": True}


@router.get("/{uid}/device-key", response_model=SiteDeviceKeyOut,
            dependencies=[Depends(require_roles("admin"))])
async def get_site_device_key(uid: str, db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(Site).where(Site.uid == uid))
    s = res.scalar_one_or_none()
    if not s:
        raise HTTPException(404, "Site not found")
    if not s.device_secret:
        s.device_secret = generate_device_secret()
        await db.commit()
        await db.refresh(s)
    return SiteDeviceKeyOut(
        uid=s.uid,
        name=s.name,
        device_secret=s.device_secret,
        last_ingest_at=s.last_ingest_at,
    )


@router.post("/{uid}/rotate-secret", response_model=SiteDeviceKeyOut,
             dependencies=[Depends(require_roles("admin"))])
async def rotate_site_secret(uid: str, db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(Site).where(Site.uid == uid))
    s = res.scalar_one_or_none()
    if not s:
        raise HTTPException(404, "Site not found")
    s.device_secret = generate_device_secret()
    await db.commit()
    await db.refresh(s)
    return SiteDeviceKeyOut(
        uid=s.uid,
        name=s.name,
        device_secret=s.device_secret,
        last_ingest_at=s.last_ingest_at,
    )
