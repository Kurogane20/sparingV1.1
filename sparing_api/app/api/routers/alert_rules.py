from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from datetime import datetime, timezone

from app.core.db import get_db
from app.api.deps import SiteScope, get_current_user, get_site_scope, require_roles
from app.models.models import AlertRule, Site
from app.schemas.alert import AlertRuleCreate, AlertRuleUpdate, AlertRuleOut
from app.utils.alert_engine import DEFAULT_ALERT_RULES
from sqlalchemy import select

router = APIRouter()


async def _get_site_by_uid(uid: str, db: AsyncSession, scope: SiteScope) -> Site:
    result = await db.execute(select(Site).where(Site.uid == uid))
    site = result.scalar_one_or_none()
    if not site:
        raise HTTPException(404, "Site not found")
    scope.check(site.id)
    return site


LIMITS = ("warning_min", "warning_max", "danger_min", "danger_max")
_DEFAULTS = {rule["field"]: tuple(rule[key] for key in LIMITS) for rule in DEFAULT_ALERT_RULES}


def _check_limits(values: dict) -> None:
    """`danger_*` is the legal limit, `warning_*` warns before it is reached."""
    early_min, early_max, low, high = (values[key] for key in LIMITS)
    both = lambda one, other: one is not None and other is not None
    if both(low, high) and low >= high or both(early_min, early_max) and early_min >= early_max:
        raise HTTPException(422, "The lower limit must be below the upper limit")
    if both(low, early_min) and early_min < low or both(early_max, high) and early_max > high:
        raise HTTPException(422, "The warnings must lie within the limits")


def _alert_rule_out(rule: AlertRule) -> AlertRuleOut:
    return AlertRuleOut(
        id=rule.id,
        site_id=rule.site_id,
        field=rule.field,
        warning_min=rule.warning_min,
        warning_max=rule.warning_max,
        danger_min=rule.danger_min,
        danger_max=rule.danger_max,
        is_active=rule.is_active,
        reference_label=rule.reference_label,
        regulation=rule.regulation,
        is_default=rule.is_active and tuple(getattr(rule, key) for key in LIMITS) == _DEFAULTS.get(rule.field),
        updated_at=rule.updated_at,
        updated_by_user_id=rule.updated_by_user_id,
    )


@router.get("", response_model=list[AlertRuleOut])
async def list_alert_rules(
    site_uid: str,
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    site = await _get_site_by_uid(site_uid, db, scope)
    result = await db.execute(
        select(AlertRule).where(AlertRule.site_id == site.id).order_by(AlertRule.field)
    )
    return [_alert_rule_out(rule) for rule in result.scalars().all()]


@router.post("", response_model=AlertRuleOut, dependencies=[Depends(require_roles("admin", "operator"))])
async def create_alert_rule(
    site_uid: str,
    data: AlertRuleCreate,
    db: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    site = await _get_site_by_uid(site_uid, db, scope)
    same = select(AlertRule.id).where(AlertRule.site_id == site.id, AlertRule.field == data.field)
    if (await db.execute(same)).first():
        raise HTTPException(409, "This parameter already has a rule")
    _check_limits(data.model_dump())
    now = datetime.now(timezone.utc)
    rule = AlertRule(
        site_id=site.id,
        field=data.field,
        warning_min=data.warning_min,
        warning_max=data.warning_max,
        danger_min=data.danger_min,
        danger_max=data.danger_max,
        reference_label=data.reference_label,
        regulation=data.regulation,
        is_active=data.is_active,
        created_at=now,
        updated_at=now,
        updated_by_user_id=_user.id,
    )
    db.add(rule)
    await db.commit()
    await db.refresh(rule)
    return _alert_rule_out(rule)


@router.patch("/{rule_id}", response_model=AlertRuleOut, dependencies=[Depends(require_roles("admin", "operator"))])
async def update_alert_rule(
    rule_id: int,
    data: AlertRuleUpdate,
    db: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    result = await db.execute(select(AlertRule).where(AlertRule.id == rule_id))
    rule = result.scalar_one_or_none()
    if not rule:
        raise HTTPException(404, "Rule not found")
    scope.check(rule.site_id)
    payload = data.model_dump(exclude_unset=True)
    _check_limits({key: payload.get(key, getattr(rule, key)) for key in LIMITS})
    for k, v in payload.items():
        setattr(rule, k, v)
    rule.updated_at = datetime.now(timezone.utc)
    rule.updated_by_user_id = _user.id
    await db.commit()
    await db.refresh(rule)
    return _alert_rule_out(rule)


@router.delete("/{rule_id}", dependencies=[Depends(require_roles("admin"))])
async def delete_alert_rule(rule_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(AlertRule).where(AlertRule.id == rule_id))
    rule = result.scalar_one_or_none()
    if not rule:
        raise HTTPException(404, "Rule not found")
    # Note: rule ownership is enforced at the role level (admin only).
    await db.delete(rule)
    await db.commit()
    return {"ok": True}
