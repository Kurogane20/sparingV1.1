"""Aggregate statistics for the v2 dashboard/analytics.

Intentionally uncached: results are viewer-scoped, and a process-global TTL
cache keyed naively would leak admin-scoped numbers to viewers (and poison the
test harness). The windowed COUNT/DATE queries are cheap at this fleet size.
"""
from datetime import date, datetime, timezone, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, func, or_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.api.deps import SiteScope, get_site_scope
from app.models.models import Site, SensorData, AlertRule
from app.utils.delivery import Delivery, load_deliveries
from app.utils.local_day import local_date_expr, local_midnight_utc, site_utc_offset
from app.utils.quality import field_quality_ok

router = APIRouter()

READINGS_PER_SITE_PER_HOUR = 30  # devices deliver hourly bursts of ~30 readings


def expected_readings(since: datetime, now: datetime, max_hours: float) -> int:
    """Readings one site makes between `since` and `now` (capped at `max_hours`)."""
    elapsed_hours = min(max_hours, max(0.0, (now - since).total_seconds() / 3600))
    return round(READINGS_PER_SITE_PER_HOUR * elapsed_hours)


async def _scoped_sites(db: AsyncSession, scope: SiteScope,
                        site_uid: str | None = None) -> list[Site]:
    q = select(Site).where(Site.is_active == True, scope.only(Site.id))
    if site_uid:
        # Narrow to a single site, still bounded by the account's scope above.
        q = q.where(Site.uid == site_uid)
    return list((await db.execute(q)).scalars().all())


@router.get("/completeness")
async def completeness(
    hours: int = Query(default=24, ge=1, le=1080),
    site_uid: str | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    now = datetime.now(timezone.utc)
    # `date_from` (e.g. today 00:00 WIB in UTC) starts the window at a fixed
    # instant instead of a rolling `now - hours`. Readings that wait for the next
    # hourly send are not due yet, so a healthy site reads 100% at any minute.
    if date_from is not None:
        since = date_from if date_from.tzinfo else date_from.replace(tzinfo=timezone.utc)
    else:
        since = now - timedelta(hours=hours)
    sites = await _scoped_sites(db, scope, site_uid)
    site_ids = [s.id for s in sites]
    # Operational-status rows (calibration/stopped/malfunction) are transmitted
    # markers, not readings: they must not inflate completeness, but they are not
    # missing either. Anomaly-flagged rows ARE delivered data and still count.
    total = sum((await load_deliveries(db, site_ids, since, now)).values(), Delivery())
    return {
        "actual": total.received,
        "expected": total.due,     # should have arrived by `as_of` — the percentage's target
        "missing": total.missing,  # a later reading arrived, these did not
        "late": total.late,        # the site has been silent for longer than a sending round
        "waiting": total.waiting,  # in the logger until the next hourly send
        "marked": total.marked,    # sent as calibration/stopped/malfunction instead of a reading
        "expected_total": len(site_ids) * READINGS_PER_SITE_PER_HOUR * hours,  # whole window
        "pct": total.pct if site_ids else 0.0,   # None: nothing is due yet
        "hours": hours,
        "as_of": now.isoformat(),
    }


async def _compliance_window(db: AsyncSession, rules, t_from: datetime, t_to: datetime):
    """(checks, violations) for every reading x its site's active danger rule.
    Readings flagged as anomalies are excluded (spec: excluded from computations,
    retained for audit)."""
    checks, violations = 0, 0
    for rule in rules:
        col = getattr(SensorData, rule.field, None)
        if col is None:
            continue
        base = (
            SensorData.site_id == rule.site_id,
            col.isnot(None),
            field_quality_ok(rule.field),
            SensorData.op_status.is_(None),
            SensorData.ts >= t_from,
            SensorData.ts < t_to,
        )
        checks += (await db.execute(select(func.count(SensorData.id)).where(*base))).scalar_one()
        vio = []
        if rule.danger_min is not None:
            vio.append(col < rule.danger_min)
        if rule.danger_max is not None:
            vio.append(col > rule.danger_max)
        if vio:
            violations += (await db.execute(
                select(func.count(SensorData.id)).where(*base, or_(*vio))
            )).scalar_one()
    return checks, violations


def _pct(checks: int, violations: int) -> float:
    return 100.0 if checks == 0 else round(100.0 * (1 - violations / checks), 1)


@router.get("/compliance")
async def compliance(
    days: int = Query(default=30, ge=1, le=365),
    site_uid: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days)
    prev_since = since - timedelta(days=days)
    sites = await _scoped_sites(db, scope, site_uid)
    site_ids = [s.id for s in sites]
    rules = []
    if site_ids:
        rules = list((await db.execute(
            select(AlertRule).where(AlertRule.site_id.in_(site_ids), AlertRule.is_active == True)
        )).scalars().all())
    checks, violations = await _compliance_window(db, rules, since, now)
    prev_checks, prev_violations = await _compliance_window(db, rules, prev_since, since)
    cur, prev = _pct(checks, violations), _pct(prev_checks, prev_violations)
    return {
        "compliance_pct": cur, "prev_pct": prev, "delta_pct": round(cur - prev, 1),
        "checked": checks, "violations": violations, "days": days,
    }


@router.get("/compliance-daily")
async def compliance_daily(
    month: str = Query(..., description="YYYY-MM"),
    site_uid: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    try:
        year, mon = int(month[:4]), int(month[5:7])
        first_day = date(year, mon, 1)
    except (ValueError, IndexError):
        raise HTTPException(400, "month harus berformat YYYY-MM")
    next_month = date(year + 1, 1, 1) if mon == 12 else date(year, mon + 1, 1)

    # site_uid narrows the month to one site (still bounded by the account's scope).
    sites = await _scoped_sites(db, scope, site_uid)

    def _norm(d) -> str:  # SQLite returns 'YYYY-MM-DD' strings, MySQL date objects
        return d if isinstance(d, str) else d.isoformat()

    # A day is the site's local calendar day (00:00–24:00 WIB/WITA/WIT), and so
    # is the month; sites sharing a UTC offset are queried together.
    by_offset: dict = {}
    for site in sites:
        offset = site_utc_offset(site.timezone, datetime(year, mon, 1))
        by_offset.setdefault(offset, []).append(site.id)
    dialect = db.get_bind().dialect.name

    data_days, danger_days, warning_days = set(), set(), set()
    for offset, site_ids in by_offset.items():
        start = local_midnight_utc(first_day, offset)
        end = local_midnight_utc(next_month, offset)
        day_expr = local_date_expr(SensorData.ts, offset, dialect)
        # Only real measurements make a day "ok" — a day containing nothing but
        # operational-status rows (calibration/stopped/malfunction) must not be
        # reported as fully compliant, since nothing was actually measured.
        rows = (await db.execute(
            select(day_expr).where(SensorData.site_id.in_(site_ids),
                                   SensorData.op_status.is_(None),
                                   SensorData.ts >= start, SensorData.ts < end)
            .group_by(day_expr)
        )).all()
        data_days |= {_norm(r[0]) for r in rows}

        rules = list((await db.execute(
            select(AlertRule).where(AlertRule.site_id.in_(site_ids), AlertRule.is_active == True)
        )).scalars().all())
        for rule in rules:
            col = getattr(SensorData, rule.field, None)
            if col is None:
                continue
            base = (SensorData.site_id == rule.site_id, col.isnot(None),
                    field_quality_ok(rule.field),
                    SensorData.op_status.is_(None),
                    SensorData.ts >= start, SensorData.ts < end)
            for level, bucket in (("danger", danger_days), ("warning", warning_days)):
                conds = []
                mn, mx = getattr(rule, f"{level}_min"), getattr(rule, f"{level}_max")
                if mn is not None:
                    conds.append(col < mn)
                if mx is not None:
                    conds.append(col > mx)
                if conds:
                    hit = (await db.execute(
                        select(day_expr).where(*base, or_(*conds)).group_by(day_expr)
                    )).all()
                    bucket.update(_norm(r[0]) for r in hit)

    days = []
    d = first_day
    while d < next_month:
        key = d.isoformat()
        if key in danger_days:
            status = "violation"
        elif key in warning_days:
            status = "warning"
        elif key in data_days:
            status = "ok"
        else:
            status = "none"
        days.append({"date": key, "status": status})
        d += timedelta(days=1)
    return {"month": month, "days": days}
