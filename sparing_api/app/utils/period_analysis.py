"""What the Analisis page shows of one site and period: figures per parameter and
per local hour, over every reading.

The database does the counting; a month holds some 21,600 readings and only one
row per hour leaves it. A value marked doubtful is left out and counted apart, and
rows with an operational status (calibration, stopped, broken) are no readings.
"""
from datetime import datetime, timedelta
from math import ceil

from sqlalchemy import and_, case, func, literal, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import SensorData, Site
from app.utils.data_history import EPOCH, MEASURED, NUMERIC_FIELDS, _outside, bucket_expr, raw_summary, site_limits
from app.utils.quality import field_quality_ok

# Across a longer silence nobody knows whether water flowed, so none is counted.
MAX_FLOW_GAP_MINUTES = 15


def _aggregates(field: str, limits: dict) -> list:
    """avg, min, max, count of the trusted values, how many are outside the limits, count of all."""
    column = getattr(SensorData, field)
    trusted = case((field_quality_ok(field), column))
    outside = _outside(column, *limits.get(field, (None, None)))
    breach = func.sum(case((and_(field_quality_ok(field), or_(*outside)), 1), else_=0)) if outside else literal(0)
    return [func.avg(trusted), func.min(trusted), func.max(trusted), func.count(trusted), breach, func.count(column)]


SIZE = 6   # figures per field in _aggregates


def _per_field(fields: list[str], values) -> dict:
    return {field: values[i * SIZE:(i + 1) * SIZE] for i, field in enumerate(fields)}


def _round(value) -> float | None:
    return None if value is None else round(float(value), 3)


async def _hours(db: AsyncSession, where: list, fields: list[str], limits: dict, offset: timedelta) -> dict[int, tuple]:
    bucket = bucket_expr(SensorData.ts, 60, offset, db.get_bind().dialect.name).label("bucket")
    rows = await db.execute(
        select(bucket, func.count(SensorData.id), *(part for field in fields for part in _aggregates(field, limits)))
        .where(*where).group_by(bucket).order_by(bucket))
    return {int(row[0]): (int(row[1]), _per_field(fields, row[2:])) for row in rows}


async def _volumes(db: AsyncSession, where: list, offset: timedelta) -> dict[int, float]:
    """m³ per hour: the flow between neighbouring readings (m³/min × minutes)."""
    dialect = db.get_bind().dialect.name
    series = select(
        SensorData.ts, SensorData.debit,
        func.lag(SensorData.ts).over(order_by=SensorData.ts).label("ts_before"),
        func.lag(SensorData.debit).over(order_by=SensorData.ts).label("debit_before"),
    ).where(*where, SensorData.debit.isnot(None), field_quality_ok("debit")).subquery()
    if dialect == "sqlite":
        minutes = (func.strftime("%s", series.c.ts) - func.strftime("%s", series.c.ts_before)) / 60.0
    else:
        minutes = func.timestampdiff(text("SECOND"), series.c.ts_before, series.c.ts) / 60.0
    bucket = bucket_expr(series.c.ts, 60, offset, dialect).label("bucket")
    rows = await db.execute(
        select(bucket, func.sum((series.c.debit + series.c.debit_before) / 2 * minutes))
        .where(minutes <= MAX_FLOW_GAP_MINUTES).group_by(bucket))
    return {int(hour): float(volume) for hour, volume in rows}


async def _spread(db: AsyncSession, where: list, field: str, count: int) -> dict:
    """Lowest and highest value with their time, and the values that 5%, half and
    95% of the readings do not exceed."""
    column = getattr(SensorData, field)
    ranked = select(
        column.label("value"), SensorData.ts,
        func.row_number().over(order_by=(column, SensorData.ts)).label("place"),
    ).where(*where, column.isnot(None), field_quality_ok(field)).subquery()
    places = {name: max(1, ceil(share * count)) for name, share in (("p5", .05), ("median", .5), ("p95", .95))}
    rows = {
        row.place: row for row in await db.execute(
            select(ranked).where(ranked.c.place.in_({1, count, *places.values()})))
    }
    end = lambda place: {"value": _round(rows[place].value), "ts": rows[place].ts}
    return {"min": end(1), "max": end(count), **{name: _round(rows[place].value) for name, place in places.items()}}


async def analyse_period(db: AsyncSession, site: Site, since: datetime, until: datetime, shift: timedelta,
                         offset: timedelta, only: tuple = NUMERIC_FIELDS) -> dict:
    """`shift` back in time lies the period to compare with, cut off at the same moment.
    `only` limits the figures to some parameters."""
    def rows_between(start, end):
        return [SensorData.site_id == site.id, SensorData.ts >= start, SensorData.ts < end]

    where = [*rows_between(since, until), MEASURED]
    summary = await raw_summary(db, where, {})
    received, seen = summary["counts"]["all"], summary["fields"]
    fields = [field for field in only if field in seen]
    if not fields:
        return {"received": received, "fields": {}, "hours": []}
    limits = await site_limits(db, site.id)
    hours = await _hours(db, where, fields, limits, offset)
    volumes = await _volumes(db, where, offset) if "debit" in fields else {}
    before = _per_field(fields, (await db.execute(
        select(*(part for field in fields for part in _aggregates(field, limits)))
        .where(*rows_between(since - shift, until - shift), MEASURED))).one())

    figures = {}
    for field in fields:
        parts = [values[field] for _, values in hours.values() if values[field][3]]
        count = sum(int(part[3]) for part in parts)
        low, high = limits.get(field, (None, None))
        figures[field] = {
            "count": count,
            "zeros": seen[field]["zeros"],
            "doubtful": seen[field]["rows"] - count,
            "breach": sum(int(part[4]) for part in parts),
            "limit_min": low, "limit_max": high,
            "avg": _round(sum(float(part[0]) * int(part[3]) for part in parts) / count) if count else None,
            **(await _spread(db, where, field, count) if count else {}),
            "before": {
                "avg": _round(before[field][0]), "count": int(before[field][3]), "breach": int(before[field][4] or 0),
            },
        }
    if "debit" in figures:
        figures["debit"]["volume_m3"] = _round(sum(volumes.values()))
    return {
        "received": received,
        "fields": figures,
        "hours": [{
            "ts": (EPOCH + timedelta(hours=hour) - offset).isoformat(),
            "received": rows,
            **{field: [*map(_round, part[:3]), int(part[3]), int(part[4])] for field, part in values.items() if part[3]},
            **({"volume": _round(volumes[hour])} if hour in volumes else {}),
        } for hour, (rows, values) in hours.items()],
    }
