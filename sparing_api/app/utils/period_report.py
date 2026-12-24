"""What a report adds to the figures of period_analysis: the stretches without
data and why, and the episodes outside the limits.

Holes are measured between the readings themselves, as on the dashboard
(delivery.py); a report only cuts them at the edges of its period.
"""
from datetime import datetime, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Alert, LoggerIncident, SensorData, Site, SiteMonitoringConfig
from app.utils.data_history import MEASURED, _outside, site_limits
from app.utils.delivery import (CADENCE_SECONDS, Delivery, _seconds_between, missing_before,
                                missing_between, owed_since)
from app.utils.monitoring_config import DEFAULT_STALE_AFTER_SECONDS
from app.utils.quality import field_quality_ok
from app.utils.time import as_utc

# Shorter silences are counted together: they cannot empty an hour of the report.
LONG_GAP = timedelta(hours=1)

# A gap larger than this between two readings outside the limits ends the episode.
# Devices read every ~2 min, so 15 min tolerates a few missed or compliant readings
# without splitting a genuinely continuous episode into many tiny ones.
EPISODE_GAP = timedelta(minutes=15)

# Why a logger was silent, in the words of a report; the times stand beside it.
CAUSES = {
    "power_or_crash": "Logger mati mendadak (listrik padam atau aplikasi berhenti)",
    # Internet alone only delays readings; these never came.
    "internet": "Internet lokasi putus, dan datanya tidak menyusul",
    "server": "Gangguan di server atau jaringan pusat",
    "planned": "Logger dimatikan dengan normal",
    "refused": "Kiriman logger ditolak server",
    "site_inactive": "Lokasi dinonaktifkan",
}


async def load_gaps(db: AsyncSession, site: Site, since: datetime, until: datetime,
                    now: datetime) -> tuple[Delivery, list[dict]]:
    """How complete the period is, and every silence in it, oldest first.

    `from` and `to` are the readings around a silence, also when they lie outside
    the period (None: there is none); `missing` counts the readings of the period."""
    of_site = SensorData.site_id == site.id
    rows = select(
        SensorData.ts, SensorData.op_status, func.lag(SensorData.ts, type_=SensorData.ts.type).over(order_by=SensorData.ts).label("previous"),
    ).where(of_site, SensorData.ts >= since, SensorData.ts < until).subquery()
    received, marked, first, newest = (await db.execute(select(
        func.count(rows.c.ts) - func.count(rows.c.op_status), func.count(rows.c.op_status),
        func.min(rows.c.ts), func.max(rows.c.ts)))).one()
    first, newest = as_utc(first), as_utc(newest)
    before = as_utc(await db.scalar(select(func.max(SensorData.ts)).where(of_site, SensorData.ts < since)))
    after = as_utc(await db.scalar(select(func.min(SensorData.ts)).where(of_site, SensorData.ts >= until)))
    # A site that never sent anything before owes readings from the day it was made.
    start = since if before else max(since, min(as_utc(site.created_at), first or until))

    gaps = []
    if first is not None:
        gaps.append((before, first, missing_before(first, start, before)))
        seconds = _seconds_between(rows.c.previous, rows.c.ts, db.get_bind().dialect.name)
        holes = await db.execute(select(rows.c.previous, rows.c.ts)
                                 .where(seconds >= CADENCE_SECONDS * 1.5).order_by(rows.c.ts))
        gaps += [(as_utc(a), as_utc(b), missing_between(as_utc(a), as_utc(b))) for a, b in holes]

    last = newest or before
    owed, waiting, late = owed_since(last, start, until), 0, 0
    if after is not None:
        gaps.append((last, after, min(owed, missing_between(last, after)) if last else owed))
    else:
        stale_after = await db.scalar(select(SiteMonitoringConfig.stale_after_seconds)
                                      .where(SiteMonitoringConfig.site_id == site.id))
        if last is not None and now - last <= timedelta(seconds=stale_after or DEFAULT_STALE_AFTER_SECONDS):
            waiting = owed          # on its way with the next hourly round
        else:
            late = owed
    delivery = Delivery(received=received, missing=sum(missing for *_, missing in gaps),
                        waiting=waiting, late=late, marked=marked)
    if late:
        gaps.append((last, None, late))
    return delivery, [{"from": a, "to": b, "missing": missing} for a, b, missing in gaps if missing > 0]


async def add_causes(db: AsyncSession, site: Site, gaps: list[dict], now: datetime) -> None:
    """Give each gap the logger outage it falls in: `cause`, and `note`, what a person
    wrote on its alarm. Both None when nothing was recorded."""
    if not gaps:
        return
    since, until = gaps[0]["from"] or as_utc(site.created_at), gaps[-1]["to"] or now
    outages = [
        (as_utc(outage.started_at), as_utc(outage.ended_at) or now, outage, alert)
        for outage, alert in (await db.execute(
            select(LoggerIncident, Alert).outerjoin(Alert, Alert.id == LoggerIncident.alert_id).where(
                LoggerIncident.site_id == site.id, LoggerIncident.started_at < until,
                or_(LoggerIncident.ended_at.is_(None), LoggerIncident.ended_at > since)))).all()
    ]
    for gap in gaps:
        def shared(outage):
            return min(outage[1], gap["to"] or now) - max(outage[0], gap["from"] or since)
        best = max(outages, key=shared, default=None)
        if best is None or shared(best) <= timedelta(0):
            gap.update(cause=None, note=None)
            continue
        _, _, outage, alert = best
        gap["cause"] = CAUSES.get(outage.cause) if outage.ended_at else "Logger belum melapor lagi"
        # The server writes notes of its own; only a person's has an author.
        gap["note"] = alert.followup_note if alert and alert.followup_by_user_id else None


def group_episodes(readings: list[tuple], low: float | None, high: float | None) -> list[dict]:
    """Readings outside the limits (ts, value), oldest first, as continuous episodes.

    A new one begins after a gap longer than EPISODE_GAP or on the other side of the
    limits. `peak` is the value furthest outside."""
    episodes: list[dict] = []
    for ts, value in readings:
        above = high is not None and value > high
        last = episodes[-1] if episodes else None
        if last and last["above"] == above and ts - last["to"] <= EPISODE_GAP:
            last.update(to=ts, count=last["count"] + 1, peak=(max if above else min)(last["peak"], value))
        else:
            episodes.append({"from": ts, "to": ts, "count": 1, "above": above, "peak": value,
                             "limit": high if above else low})
    return episodes


async def load_episodes(db: AsyncSession, site: Site, fields: tuple, since: datetime, until: datetime) -> list[dict]:
    """The episodes outside the site's limits of every parameter, oldest first."""
    episodes = []
    for field, limits in (await site_limits(db, site.id)).items():
        if field not in fields:
            continue
        column = getattr(SensorData, field)
        rows = await db.execute(select(SensorData.ts, column).where(
            SensorData.site_id == site.id, SensorData.ts >= since, SensorData.ts < until,
            MEASURED, and_(field_quality_ok(field), or_(*_outside(column, *limits)))).order_by(SensorData.ts))
        episodes += [{"field": field, **episode} for episode in group_episodes(
            [(as_utc(ts), round(float(value), 3)) for ts, value in rows], *limits)]
    return sorted(episodes, key=lambda episode: episode["from"])
