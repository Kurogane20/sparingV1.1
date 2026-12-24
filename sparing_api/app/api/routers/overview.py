"""Command-center overview: every site's live status in one admin-only call.

Aggregates online/logger status, compliance, active alarms, today's completeness,
and the latest parameter values per site. Admin-only — it deliberately spans ALL
sites (no viewer scoping), so it must never be exposed to viewers/operators.
"""
from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.api.deps import require_roles
from app.models.models import Site, SensorData, AlertRule, Alert, LoggerStatus
from app.utils.delivery import load_deliveries
from app.utils.device_health import compute_health_status
from app.api.routers.stats import (
    READINGS_PER_SITE_PER_HOUR, _compliance_window, _pct,
)
from app.utils.local_day import local_midnight_utc, site_utc_offset

router = APIRouter()

LAST_PARAM_FIELDS = ["ph", "tss", "cod", "nh3n", "debit"]
# Preference order for the per-card sparkline: the first field with enough recent
# non-null points wins, so every card shows a live mini-trend of whatever it
# actually measures.
SPARK_PREF = ["debit", "tss", "cod", "ph", "nh3n"]
SPARK_POINTS = 24


def _aware(dt):
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _local_midnight_utc(now: datetime, timezone_name: str | None) -> datetime:
    """Start of the site's local today, expressed as a UTC instant."""
    offset = site_utc_offset(timezone_name, now)
    return local_midnight_utc((now + offset).date(), offset)


@router.get("", dependencies=[Depends(require_roles("admin"))])
async def overview(db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    since_24h = now - timedelta(hours=24)

    sites = list((await db.execute(
        select(Site).where(Site.is_active == True).order_by(Site.name)
    )).scalars().all())

    # ── Bulk lookups (avoid per-site round-trips for shared data) ──────
    alarm_rows = (await db.execute(
        select(Alert.site_id, Alert.threshold_type, func.count(Alert.id))
        .where(Alert.status == "active")
        .group_by(Alert.site_id, Alert.threshold_type)
    )).all()
    active_by_site: dict[int, int] = {}
    danger_by_site: dict[int, int] = {}
    for site_id, ttype, cnt in alarm_rows:
        active_by_site[site_id] = active_by_site.get(site_id, 0) + cnt
        if ttype == "danger":
            danger_by_site[site_id] = danger_by_site.get(site_id, 0) + cnt

    logger_rows = (await db.execute(select(LoggerStatus))).scalars().all()
    logger_by_site = {ls.site_id: ls for ls in logger_rows}

    rules = list((await db.execute(
        select(AlertRule).where(AlertRule.is_active == True)
    )).scalars().all())
    rules_by_site: dict[int, list] = {}
    for r in rules:
        rules_by_site.setdefault(r.site_id, []).append(r)

    # Today's completeness, since each site's local midnight: the same rule as the
    # Dashboard "Kelengkapan hari ini" card, so the two numbers match.
    sites_by_midnight: dict[datetime, list[int]] = {}
    for site in sites:
        sites_by_midnight.setdefault(_local_midnight_utc(now, site.timezone), []).append(site.id)
    deliveries = {}
    for midnight, ids in sites_by_midnight.items():
        deliveries.update(await load_deliveries(db, ids, midnight, now))

    items = []
    online_count = 0
    total_active_alarms = 0
    sites_with_danger = 0
    compliance_values = []

    for site in sites:
        # Latest real reading (op_status rows are markers, not measurements)
        last_row = (await db.execute(
            select(SensorData).where(
                SensorData.site_id == site.id,
                SensorData.op_status.is_(None),
            ).order_by(SensorData.ts.desc()).limit(1)
        )).scalar_one_or_none()

        last_seen = _aware(last_row.ts) if last_row else None
        status = compute_health_status(last_seen)
        if status == "online":
            online_count += 1

        last_values = {}
        if last_row:
            for f in LAST_PARAM_FIELDS:
                last_values[f] = getattr(last_row, f)

        # Recent series for the card sparkline (chronological). Pick the preferred
        # field that has the most non-null points among the last SPARK_POINTS
        # readings.
        spark_rows = (await db.execute(
            select(SensorData.ph, SensorData.tss, SensorData.cod,
                   SensorData.nh3n, SensorData.debit).where(
                SensorData.site_id == site.id,
                SensorData.op_status.is_(None),
            ).order_by(SensorData.ts.desc()).limit(SPARK_POINTS)
        )).all()
        spark_field, spark_values = None, []
        for f in SPARK_PREF:
            vals = [getattr(r, f) for r in reversed(spark_rows) if getattr(r, f) is not None]
            if len(vals) >= 2:
                spark_field, spark_values = f, [round(float(v), 3) for v in vals]
                break

        active = active_by_site.get(site.id, 0)
        danger = danger_by_site.get(site.id, 0)
        total_active_alarms += active
        if danger > 0:
            sites_with_danger += 1

        # Compliance over the last 24h using this site's danger rules
        site_rules = rules_by_site.get(site.id, [])
        checks, violations = await _compliance_window(db, site_rules, since_24h, now)
        compliance_pct = _pct(checks, violations) if checks > 0 else None
        if compliance_pct is not None:
            compliance_values.append(compliance_pct)

        today = deliveries[site.id]
        ls = logger_by_site.get(site.id)
        items.append({
            "uid": site.uid,
            "name": site.name,
            "status": status,                       # online | warning | offline | unknown
            "last_seen": last_seen.isoformat() if last_seen else None,
            "last_values": last_values,
            "active_alarms": active,
            "danger_alarms": danger,
            "compliance_pct": compliance_pct,       # null when no rules/data
            "completeness_pct": today.pct,          # null while nothing is due yet
            # Received / due so far / whole day — for the three-part day bar.
            "completeness_actual": today.received,
            "completeness_expected": today.due,
            "completeness_missing": today.missing,
            "completeness_late": today.late,
            "completeness_waiting": today.waiting,
            "completeness_marked": today.marked,
            "completeness_expected_total": READINGS_PER_SITE_PER_HOUR * 24,
            "logger_state": ls.state if ls else None,
            "logger_last_heartbeat_at": _aware(ls.last_heartbeat_at).isoformat() if ls and ls.last_heartbeat_at else None,
            "spark_field": spark_field,
            "spark": spark_values,
        })

    avg_compliance = round(sum(compliance_values) / len(compliance_values), 1) if compliance_values else None
    return {
        "generated_at": now.isoformat(),
        "totals": {
            "site_count": len(sites),
            "online_count": online_count,
            "offline_count": len(sites) - online_count,
            "total_active_alarms": total_active_alarms,
            "sites_with_danger": sites_with_danger,
            "avg_compliance_pct": avg_compliance,
        },
        "sites": items,
    }
