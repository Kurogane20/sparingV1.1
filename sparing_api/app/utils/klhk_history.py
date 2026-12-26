"""What each logger delivered to KLHK, package by package.

A logger sends to KLHK itself and reports every outcome as a "klhk_send" event.
Events survive a power cut and are sent again after a lost answer, so they can
arrive late, twice, or in the wrong order: a package only ever moves forward
(waiting -> rejected/dropped -> sent), whatever order they come in.
"""
import json
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import KlhkDelivery
from app.utils.time import as_utc

EVENT_TYPE = "klhk_send"
# A package leaves right after its last reading; later than this it came from the queue.
LATE_AFTER = timedelta(minutes=15)
_RANK = {"waiting": 0, "rejected": 1, "dropped": 1, "sent": 2}
_EARLIEST = datetime(2020, 1, 1, tzinfo=timezone.utc)


def _moment(value) -> datetime:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("not a unix time")
    moment = datetime.fromtimestamp(int(value), tz=timezone.utc)
    if moment < _EARLIEST:
        raise ValueError("before any logger existed")
    return moment


def parse(event: dict) -> dict | None:
    """The package an event tells about; None when it cannot be read."""
    try:
        told = json.loads(event.get("detail") or "")
        first, last = _moment(told["from"]), _moment(told["to"])
        parts = [[_moment(a), _moment(b)] for a, b in told.get("parts") or []]
        if told["result"] not in _RANK or last < first or any(b < a or a < first or b > last for a, b in parts):
            return None
        return {
            "data_from": first, "data_to": last, "readings": int(told["rows"]), "state": told["result"],
            "parts": [[a.isoformat(), b.isoformat()] for a, b in parts] or None,
            "reason": str(told.get("reason") or "")[:32] or None,
            "info": str(told.get("info") or "")[:255] or None,
            "at": _moment(event.get("ts")),
        }
    except (KeyError, TypeError, ValueError, OSError, OverflowError):
        return None


async def store(db: AsyncSession, site_id: int, packages: list[dict]) -> None:
    """Bring the site's history up to date; the caller commits."""
    if not packages:
        return
    rows = {as_utc(row.data_from): row for row in (await db.execute(select(KlhkDelivery).where(
        KlhkDelivery.site_id == site_id, KlhkDelivery.data_from.in_({p["data_from"] for p in packages}),
    ))).scalars()}
    for told in packages:
        row = rows.get(told["data_from"])
        if row is None:
            row = rows[told["data_from"]] = KlhkDelivery(
                site_id=site_id, tried_at=told["at"], state="waiting",
                **{key: told[key] for key in ("data_from", "data_to", "readings", "parts")})
            db.add(row)
        row.tried_at = min(as_utc(row.tried_at), told["at"])
        if _RANK[told["state"]] < _RANK[row.state]:
            continue
        if told["state"] == "sent":
            # A second "sent" is a package that was already there: the first one counts.
            row.sent_at = min(as_utc(row.sent_at), told["at"]) if row.sent_at else told["at"]
            row.reason = row.reason or told["reason"]   # why it was late
        else:
            row.reason, row.info = told["reason"], told["info"]
        row.state = told["state"]


def delivery_out(row: KlhkDelivery, with_info: bool) -> dict:
    first, last, sent = as_utc(row.data_from), as_utc(row.data_to), as_utc(row.sent_at)
    out = {
        "from": first.isoformat(), "to": last.isoformat(),
        "parts": row.parts or [[first.isoformat(), last.isoformat()]],
        "readings": row.readings, "state": row.state, "late": bool(sent and sent - last > LATE_AFTER),
        "sent_at": sent.isoformat() if sent else None, "reason": row.reason,
    }
    if with_info:
        out["info"] = row.info
    return out
