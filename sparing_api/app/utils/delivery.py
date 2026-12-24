"""Which readings a site still owes the server, and which of them are lost.

A logger reads every 2 minutes but sends once an hour, so up to an hour of
readings is always on its way. Counting those as missing made every healthy
site look as if it had lost data that no logger had reported. A reading is
missing only when a later one did arrive.

Holes are measured between the readings themselves, not against a clock: a
logger takes slightly more than 2 minutes per round and records about 718
readings on a perfect day, not 720.
"""
import math
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import and_, case, func, literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import SensorData, SiteMonitoringConfig
from app.utils.monitoring_config import DEFAULT_STALE_AFTER_SECONDS
from app.utils.time import as_utc

CADENCE_SECONDS = 120


@dataclass(frozen=True)
class Delivery:
    received: int = 0
    missing: int = 0   # a later reading arrived, these did not
    waiting: int = 0   # read since the newest arrival, sent with the next hourly round
    late: int = 0      # the same, but nothing has arrived for longer than a round takes
    marked: int = 0    # sent as an operational marker (calibration, stopped, broken) instead of a reading

    @property
    def due(self) -> int:
        """Readings that should have reached the server by now."""
        return self.received + self.missing + self.late + self.marked

    @property
    def pct(self) -> float | None:
        """Received out of due; None while nothing is due yet."""
        return min(100.0, round(self.received * 100 / self.due, 1)) if self.due else None

    def __add__(self, other: "Delivery") -> "Delivery":
        return Delivery(self.received + other.received, self.missing + other.missing,
                        self.waiting + other.waiting, self.late + other.late, self.marked + other.marked)


def missing_between(previous: datetime, current: datetime, cadence_seconds: int = CADENCE_SECONDS) -> int:
    """Readings that should lie between two that arrived."""
    return max(0, math.floor((current - previous).total_seconds() / cadence_seconds + 0.5) - 1)


def missing_before(first: datetime, since: datetime, previous: datetime | None,
                   cadence_seconds: int = CADENCE_SECONDS) -> int:
    """Readings of the period that should have come before its first one."""
    of_the_period = math.floor((first - since).total_seconds() / cadence_seconds)
    if previous is None:
        return max(0, of_the_period)
    return max(0, min(of_the_period, missing_between(previous, first, cadence_seconds)))


def owed_since(newest: datetime | None, since: datetime, until: datetime,
               cadence_seconds: int = CADENCE_SECONDS) -> int:
    """Readings of the period made after the newest arrival."""
    of_the_period = max(0, math.ceil((until - since).total_seconds() / cadence_seconds))
    if newest is None:
        return of_the_period
    return max(0, min(of_the_period, math.ceil((until - newest).total_seconds() / cadence_seconds) - 1))


def _seconds_between(earlier, later, dialect: str):
    if dialect == "mysql":
        return func.timestampdiff(literal_column("SECOND"), earlier, later)
    return (func.julianday(later) - func.julianday(earlier)) * 86400.0


async def load_deliveries(db: AsyncSession, site_ids: list[int], since: datetime,
                          now: datetime) -> dict[int, Delivery]:
    """The Delivery of each site from `since` until `now`."""
    if not site_ids:
        return {}
    since, now = as_utc(since), as_utc(now)
    stale_after = dict((await db.execute(
        select(SiteMonitoringConfig.site_id, SiteMonitoringConfig.stale_after_seconds)
        .where(SiteMonitoringConfig.site_id.in_(site_ids)))).all())
    # Far enough back to see the last reading before the period.
    lookback = timedelta(seconds=max([DEFAULT_STALE_AFTER_SECONDS, *stale_after.values()]))
    rows = select(
        SensorData.site_id, SensorData.ts, SensorData.op_status,
        func.lag(SensorData.ts).over(partition_by=SensorData.site_id, order_by=SensorData.ts).label("previous"),
    ).where(
        SensorData.site_id.in_(site_ids), SensorData.ts >= since - lookback,
    ).subquery()
    seconds = _seconds_between(rows.c.previous, rows.c.ts, db.get_bind().dialect.name)
    hole = and_(rows.c.previous >= since, seconds >= CADENCE_SECONDS * 1.5)
    found = {row.site_id: row for row in (await db.execute(select(
        rows.c.site_id,
        func.sum(case((and_(rows.c.ts >= since, rows.c.op_status.is_(None)), 1), else_=0)).label("received"),
        func.sum(case((and_(rows.c.ts >= since, rows.c.op_status.is_not(None)), 1), else_=0)).label("marked"),
        func.sum(case((hole, func.round(seconds / CADENCE_SECONDS) - 1), else_=0)).label("holes"),
        func.min(case((rows.c.ts >= since, rows.c.ts))).label("first"),
        func.max(case((rows.c.ts < since, rows.c.ts))).label("before"),
        func.max(rows.c.ts).label("newest"),
    ).group_by(rows.c.site_id))).all()}

    out = {}
    for site_id in site_ids:
        row = found.get(site_id)
        newest = as_utc(row.newest) if row else None
        owed = owed_since(newest, since, now)
        on_its_way = newest is not None and now - newest <= timedelta(
            seconds=stale_after.get(site_id, DEFAULT_STALE_AFTER_SECONDS))
        missing = 0
        if row and row.first:
            missing = int(row.holes) + missing_before(as_utc(row.first), since, as_utc(row.before))
        out[site_id] = Delivery(
            received=int(row.received) if row else 0, missing=missing,
            waiting=owed if on_its_way else 0, late=0 if on_its_way else owed,
            marked=int(row.marked) if row else 0,
        )
    return out
