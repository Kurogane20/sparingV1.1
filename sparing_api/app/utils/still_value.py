"""When a value that does not move is worth a remark, and how to say so.

Used for incoming readings (anomaly_engine) and for the dashboard's event list
(timeseries_service), so both apply the same limits and use the same words.
"""
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.utils.logger_diagnosis import duration_text
from app.utils.monitoring_config import PARAMETER_META
from app.utils.time import as_utc

STILL_MIN_MINUTES = 15
# Calm water keeps the same two decimals for hours. Longest standstill of a
# sensor that kept moving, December 2026: pH 9.4 h, a slow debit 2.6 h.
STILL_MIN_MINUTES_BY_FIELD = {"ph": 12 * 60, "debit": 3 * 60}
# Across a longer silence (more than one missed hourly delivery) nobody knows
# what the value did, so the run ends there.
MAX_SILENCE = timedelta(hours=2)
LOOKBACK = timedelta(days=7)
_CHUNK = 1000

_LABELS = {"cod": "COD", "nh3n": "NH3-N", "temp": "suhu"}
_UNITS = {"cod": "mg/L", "nh3n": "mg/L", "temp": "°C"}


def still_limit_minutes(field: str) -> int:
    return STILL_MIN_MINUTES_BY_FIELD.get(field, STILL_MIN_MINUTES)


def is_no_flow(field: str, value: float) -> bool:
    """A debit of 0 is a measurement (nothing flows), not a stuck sensor."""
    return field == "debit" and value == 0


def minutes_between(start: datetime, end: datetime) -> float:
    return (end - start).total_seconds() / 60


def value_runs(samples: list) -> list[tuple[datetime, datetime, float]]:
    """(start, end, value) of each stretch in which the value stays the same.
    samples: (ts, value) in ascending order, without empty values."""
    runs: list[tuple[datetime, datetime, float]] = []
    for ts, value in samples:
        if runs and runs[-1][2] == value and ts - runs[-1][1] <= MAX_SILENCE:
            runs[-1] = (runs[-1][0], ts, value)
        else:
            runs.append((ts, ts, value))
    return runs


async def still_since(db: AsyncSession, site_id: int, field: str, value: float, start: datetime) -> datetime:
    """Start of the run that is already under way at `start`, at most LOOKBACK earlier.

    Compared here rather than in SQL: MySQL stores these columns as FLOAT, where
    7.86 never equals the 7.86 of a query."""
    from app.models.models import SensorData
    column = getattr(SensorData, field)
    earliest, since = start - LOOKBACK, start
    while True:
        rows = (await db.execute(
            select(SensorData.ts, column).where(
                SensorData.site_id == site_id,
                SensorData.ts < since.replace(tzinfo=None),
                SensorData.ts >= earliest.replace(tzinfo=None),
                SensorData.op_status.is_(None),
                column.isnot(None),
            ).order_by(SensorData.ts.desc()).limit(_CHUNK)
        )).all()
        for ts, earlier in rows:
            if earlier != value or since - as_utc(ts) > MAX_SILENCE:
                return since
            since = as_utc(ts)
        if len(rows) < _CHUNK:
            return since


def still_sentence(field: str, value: float, minutes: float) -> str:
    meta = PARAMETER_META.get(field, {})
    label, unit = meta.get("label") or _LABELS.get(field, field), meta.get("unit") or _UNITS.get(field, "")
    number = f"{value:.2f}".replace(".", ",")
    return f"Nilai {label} tidak berubah selama {duration_text(minutes)} (tetap {number}{f' {unit}' if unit else ''})"


def no_flow_sentence(minutes: float) -> str:
    return f"Tidak ada aliran selama {duration_text(minutes)}"
