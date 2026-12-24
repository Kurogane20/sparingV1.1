"""What can be said about each sensor of a site right now, in words to act on.

Judged from the newest reading and the logger's own report. `sensor_health` is
not enough: it keeps the verdict of the last delivery, so the sensors of a
logger that died weeks ago would still be called normal.
"""
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import LoggerStatus, SensorData, SensorHealth, Site, SiteMonitoringConfig
from app.utils.anomaly_engine import OPTIONAL_FIELDS, PLAUSIBLE_RANGES, check_implausible, flatline_result, never_reported
from app.utils.logger_diagnosis import DOWN_AFTER, SENSOR_FAIL_AFTER, SENSOR_NAMES, duration_text, local_text
from app.utils.monitoring_config import DEFAULT_STALE_AFTER_SECONDS
from app.utils.still_value import LOOKBACK, STILL_MIN_MINUTES, is_no_flow, minutes_between, still_since
from app.utils.time import as_utc

# state: problem (needs a look), unknown (no recent word), idle (nothing is
# measured, for a normal reason), ok, not_installed
_ORDER = {"problem": 0, "unknown": 1, "idle": 2, "ok": 2, "not_installed": 3}
_MARKERS = {-1: ("idle", "Alat berhenti", None), -2: ("idle", "Sedang kalibrasi", None),
            -3: ("problem", "Alat dilaporkan rusak", None)}
Verdict = tuple[str, str, str | None]   # state, text, hint


def _length(minutes: float) -> str:
    # still_since looks no further back than LOOKBACK.
    return "lebih dari 7 hari" if timedelta(minutes=minutes) >= LOOKBACK - timedelta(hours=2) else duration_text(minutes)


async def _judge_value(db: AsyncSession, site_id: int, field: str, value: float, ts: datetime,
                       health: SensorHealth | None) -> Verdict:
    name = SENSOR_NAMES[field]
    if check_implausible(field, value):
        low, high = PLAUSIBLE_RANGES[field]
        return "problem", "Nilai tidak wajar", f"Wajarnya {low:g}–{high:g}. Periksa sensor {name}."
    since = await still_since(db, site_id, field, value, ts)
    minutes = minutes_between(since, ts)
    if is_no_flow(field, value):
        return "idle", "Tidak ada aliran" + (f" selama {_length(minutes)}" if minutes >= STILL_MIN_MINUTES else ""), None
    if flatline_result(field, value, since, ts):
        return "problem", f"Nilai tidak berubah selama {_length(minutes)}", f"Periksa apakah sensor {name} macet atau kotor."
    if health is not None and health.anomaly_type == "spike" and as_utc(health.updated_at) == ts:
        return "problem", "Bacaan terakhir melonjak", f"Bila berulang, periksa sensor {name}."
    return "ok", "Terbaca normal", None


async def sensor_conditions(db: AsyncSession, site: Site, now: datetime) -> dict:
    """{"why", "note", "sensors"}: one row per sensor, those that need a look first, and why
    nothing recent is known, once for all of them: the reason alone (why) and as the note
    above the table. No rows for a site without readings."""
    now = as_utc(now)
    newest = (await db.execute(
        select(SensorData.ts, SensorData.op_status).where(SensorData.site_id == site.id)
        .order_by(SensorData.ts.desc()).limit(1))).first()
    if newest is None:
        return {"why": None, "note": None, "sensors": []}
    newest_ts = as_utc(newest.ts)
    logger = await db.scalar(select(LoggerStatus).where(LoggerStatus.site_id == site.id).limit(1))
    health = {row.field: row for row in await db.scalars(select(SensorHealth).where(SensorHealth.site_id == site.id))}
    stale_after = await db.scalar(
        select(SiteMonitoringConfig.stale_after_seconds).where(SiteMonitoringConfig.site_id == site.id))

    heartbeat = as_utc(logger.last_heartbeat_at) if logger else None
    alive = heartbeat is not None and now - heartbeat <= DOWN_AFTER
    silent = now - newest_ts > timedelta(seconds=stale_after or DEFAULT_STALE_AFTER_SECONDS)
    fail_since = as_utc(logger.sensor_fail_since) if logger else None
    failing = set()
    if alive and fail_since is not None and now - fail_since >= SENSOR_FAIL_AFTER:
        failing = {field for field in SENSOR_NAMES if getattr(logger, f"{field}_ok") is False}

    why = None
    if silent:
        if alive:
            why = f"Logger hidup, tetapi datanya belum terkirim sejak {local_text(newest_ts, site.timezone, now)}"
        elif heartbeat is not None:
            why = f"Logger mati sejak {local_text(heartbeat, site.timezone, now)}"
        else:
            why = f"Tidak ada data sejak {local_text(newest_ts, site.timezone, now)}"

    async def judge(field: str, value: float | None, ts: datetime | None) -> Verdict:
        if field in failing:
            # The logger keeps one start for all its sensors: only name it when it can be no other's.
            since = f" sejak {local_text(fail_since, site.timezone, now)}" if failing == {field} else ""
            return "problem", f"Gagal dibaca{since}", f"Periksa kabel atau sensor {SENSOR_NAMES[field]}."
        if not silent and newest.op_status in _MARKERS:
            return _MARKERS[newest.op_status]
        if value is None:
            verdict = "problem", "Tidak ada nilai selama 7 hari terakhir", f"Periksa kabel atau sensor {SENSOR_NAMES[field]}."
        else:
            verdict = await _judge_value(db, site.id, field, value, ts, health.get(field))
        if not silent:
            return verdict
        state, text, _ = verdict
        return "unknown", "Tidak diketahui", f"Sebelum itu: {text[0].lower()}{text[1:]}" if state == "problem" else None

    rows = []
    for field in SENSOR_NAMES:
        column = getattr(SensorData, field)
        last = (await db.execute(
            select(SensorData.ts, column).where(
                SensorData.site_id == site.id, SensorData.op_status.is_(None), column.is_not(None),
                SensorData.ts >= (newest_ts - LOOKBACK).replace(tzinfo=None),
            ).order_by(SensorData.ts.desc()).limit(1))).first()
        ts, value = (as_utc(last[0]), last[1]) if last else (None, None)
        if field in OPTIONAL_FIELDS and not value and await never_reported(db, site.id, field, newest_ts):
            state, text, hint, value, ts = "not_installed", "Tidak terpasang", None, None, None
        else:
            state, text, hint = await judge(field, value, ts)
        rows.append({"field": field, "state": state, "text": text, "hint": hint, "value": value, "ts": ts})
    note = f"{why}. Yang tampil adalah bacaan terakhirnya." if why else None
    return {"why": why, "note": note, "sensors": sorted(rows, key=lambda row: _ORDER[row["state"]])}
