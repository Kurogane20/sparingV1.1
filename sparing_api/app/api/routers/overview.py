"""Command Center: what is known about every site right now, in one admin-only call.

Facts only, each from the rule the other pages use, so that no two pages disagree:
the logger as on the Logger page, the sensors as in the dashboard's sensor table,
and today's data as in its completeness card. The web app words and sorts them.

It spans all sites on purpose (no site scope), so it is never open to other roles.
"""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.api.routers.stats import READINGS_PER_SITE_PER_HOUR
from app.core.db import get_db
from app.models.models import AlertRule, SensorData, Site
from app.utils.delivery import Delivery, load_deliveries
from app.utils.local_day import local_midnight_utc, site_utc_offset
from app.utils.logger_diagnosis import SENSOR_NAMES
from app.utils.logger_incidents import diagnose_or_unknown, load_site_inputs
from app.utils.quality import field_quality_ok
from app.utils.sensor_condition import sensor_conditions

router = APIRouter()

LIMITS = ("warning_min", "warning_max", "danger_min", "danger_max")


def _outside(rule: AlertRule):
    """SQL condition: a reading that breaks this limit, as the compliance figures count it."""
    column = getattr(SensorData, rule.field)
    broken = []
    if rule.danger_min is not None:
        broken.append(column < rule.danger_min)
    if rule.danger_max is not None:
        broken.append(column > rule.danger_max)
    return and_(field_quality_ok(rule.field), or_(*broken))


async def _outside_today(db: AsyncSession, site_id: int, rules: dict[str, AlertRule], since: datetime) -> dict[str, int]:
    """How many of the day's readings were outside each limit."""
    if not rules:
        return {}
    row = (await db.execute(
        select(*[func.sum(case((_outside(rule), 1), else_=0)).label(field) for field, rule in rules.items()])
        .where(SensorData.site_id == site_id, SensorData.op_status.is_(None), SensorData.ts >= since))).one()
    return {field: int(count or 0) for field, count in row._mapping.items()}


def _today(delivery: Delivery) -> dict:
    """The day so far, with the names the dashboard's /stats/completeness uses."""
    return {
        "pct": delivery.pct,   # None while nothing is due yet
        "actual": delivery.received, "expected": delivery.due, "missing": delivery.missing,
        "late": delivery.late, "waiting": delivery.waiting, "marked": delivery.marked,
        "expected_total": READINGS_PER_SITE_PER_HOUR * 24,
    }


@router.get("", dependencies=[Depends(require_roles("admin"))])
async def overview(db: AsyncSession = Depends(get_db)):
    now = datetime.now(timezone.utc)
    sites = {site.id: site for site in await db.scalars(select(Site).where(Site.is_active == True))}

    rules: dict[int, dict[str, AlertRule]] = {}
    for rule in await db.scalars(select(AlertRule).where(
            AlertRule.is_active == True, AlertRule.field.in_(SENSOR_NAMES),
            or_(AlertRule.danger_min.is_not(None), AlertRule.danger_max.is_not(None)))):
        rules.setdefault(rule.site_id, {})[rule.field] = rule

    midnights = {}   # start of each site's own day
    for site in sites.values():
        offset = site_utc_offset(site.timezone, now)
        midnights[site.id] = local_midnight_utc((now + offset).date(), offset)
    today: dict[int, Delivery] = {}
    for midnight in set(midnights.values()):
        today |= await load_deliveries(db, [i for i, start in midnights.items() if start == midnight], midnight, now)

    rows = []
    for inp in await load_site_inputs(db, now):
        site, limits = sites[inp.site_id], rules.get(inp.site_id, {})
        logger = diagnose_or_unknown(inp, now)
        condition = await sensor_conditions(db, site, now)
        outside = await _outside_today(db, site.id, limits, midnights[site.id])
        rows.append({
            "uid": site.uid, "name": site.name, "company_name": site.company_name, "timezone": inp.timezone,
            "created_at": logger["site_created_at"], "last_data_at": logger["last_data_at"],
            "logger": {key: logger[key] for key in ("state", "since", "last_heartbeat_at")} | {
                "findings": [{key: finding[key] for key in ("code", "severity", "title")} for finding in logger["findings"]]},
            "silent": condition["why"],   # why nothing recent is known; None while data arrives
            "sensors": [{
                **sensor,
                "rule": {key: getattr(limits[sensor["field"]], key) for key in LIMITS} if sensor["field"] in limits else None,
                "outside_today": outside.get(sensor["field"], 0),
            } for sensor in condition["sensors"]],
            "today": _today(today[site.id]),
        })
    return {"generated_at": now.isoformat(), "sites": rows}
