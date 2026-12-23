"""Queries behind GET /data: which readings to show, how many of each kind the
period holds, and averages per hour or day on the site's own clock.

"Over the limit" is judged by the site's active alert rules and never on a value
that is itself marked doubtful, the same way the dashboard and the alarms judge it.
"""
from datetime import datetime, timedelta

from sqlalchemy import Integer, and_, case, cast, false, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import AlertRule, SensorData
from app.utils.quality import field_quality_ok

NUMERIC_FIELDS = ("ph", "tss", "debit", "nh3n", "cod", "temp", "rh",
                  "wind_speed_kmh", "wind_deg", "noise", "co", "so2", "no2",
                  "o3", "pm25", "pm10", "tvoc", "voltage", "current")
BUCKET_MINUTES = {"hourly": 60, "daily": 24 * 60}
ROW_KINDS = ("breach", "flagged", "status")
EPOCH = datetime(1970, 1, 1)

MEASURED = SensorData.op_status.is_(None)
KIND_CLAUSES = {
    "flagged": and_(MEASURED, SensorData.quality_flag.isnot(None)),
    "status": SensorData.op_status.isnot(None),
}


async def site_limits(db: AsyncSession, site_id: int) -> dict[str, tuple[float | None, float | None]]:
    """field -> (min, max) of the site's active limits."""
    rules = (await db.execute(
        select(AlertRule).where(AlertRule.site_id == site_id, AlertRule.is_active == True)
    )).scalars().all()
    return {
        rule.field: (rule.danger_min, rule.danger_max) for rule in rules
        if rule.field in NUMERIC_FIELDS and (rule.danger_min is not None or rule.danger_max is not None)
    }


def _outside(value, low: float | None, high: float | None) -> list:
    return ([value < low] if low is not None else []) + ([value > high] if high is not None else [])


def kind_clause(kind: str, limits: dict):
    """SQL condition for one of ROW_KINDS."""
    if kind != "breach":
        return KIND_CLAUSES[kind]
    fields = [
        and_(field_quality_ok(field), or_(*_outside(getattr(SensorData, field), low, high)))
        for field, (low, high) in limits.items()
    ]
    return and_(MEASURED, or_(*fields)) if fields else false()


async def raw_summary(db: AsyncSession, where: list, limits: dict) -> dict:
    """Rows of each kind in the period, and which fields carry readings at all
    (`zeros`: how many of them are 0, which is all an unfitted sensor sends)."""
    def rows_where(condition):
        return func.coalesce(func.sum(case((condition, 1), else_=0)), 0)

    columns = [getattr(SensorData, field) for field in NUMERIC_FIELDS]
    row = (await db.execute(select(
        func.count(SensorData.id),
        *(rows_where(kind_clause(kind, limits)) for kind in ROW_KINDS),
        *(func.count(column) for column in columns),
        *(rows_where(column == 0) for column in columns),
    ).where(*where))).one()
    values = [int(value) for value in row]
    counts = dict(zip(("all", *ROW_KINDS), values))
    offset = len(counts)
    readings, zeros = values[offset:offset + len(columns)], values[offset + len(columns):]
    return {
        "counts": counts,
        "fields": {f: {"rows": n, "zeros": z} for f, n, z in zip(NUMERIC_FIELDS, readings, zeros) if n},
    }


def bucket_expr(column, minutes: int, offset: timedelta, dialect: str):
    """Whole local hours/days since 1970 for a UTC column."""
    if dialect == "sqlite":
        since_epoch = cast(func.strftime("%s", column), Integer) // 60
    else:
        since_epoch = func.timestampdiff(text("MINUTE"), text("'1970-01-01 00:00:00'"), column, type_=Integer)
    return (since_epoch + int(offset.total_seconds() // 60)) // minutes


async def averages(db: AsyncSession, where: list, minutes: int, offset: timedelta) -> list[dict]:
    """One dict per local hour/day with readings, oldest first: ts (its start, in
    UTC), count, and each field's mean. Operational-status rows and doubtful values
    are left out of the means, per field, so one stuck sensor does not drop the
    row's other readings; an old whole-row flag drops the row."""
    bucket = bucket_expr(SensorData.ts, minutes, offset, db.get_bind().dialect.name).label("bucket")
    rows = (await db.execute(
        select(bucket, func.count(SensorData.id), *(
            func.avg(case((field_quality_ok(field), getattr(SensorData, field)))) for field in NUMERIC_FIELDS
        ))
        .where(*where, MEASURED, or_(SensorData.quality_flag.is_(None), SensorData.quality_fields.isnot(None)))
        .group_by(bucket)
        .order_by(bucket)
    )).all()
    return [{
        "ts": (EPOCH + timedelta(minutes=int(row[0]) * minutes) - offset).isoformat(),
        "count": row[1],
        **{f: None if mean is None else round(float(mean), 3) for f, mean in zip(NUMERIC_FIELDS, row[2:])},
    } for row in rows]


def average_breaches(item: dict, limits: dict) -> bool:
    return any(
        item[field] is not None and any(_outside(item[field], low, high))
        for field, (low, high) in limits.items()
    )


def averages_summary(items: list[dict], limits: dict) -> dict:
    fields = {}
    for field in NUMERIC_FIELDS:
        values = [item[field] for item in items if item[field] is not None]
        if values:
            fields[field] = {"rows": len(values), "zeros": sum(value == 0 for value in values)}
    return {
        "counts": {"all": len(items), "breach": sum(average_breaches(item, limits) for item in items)},
        "fields": fields,
    }
