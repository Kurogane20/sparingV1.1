"""Logger telemetry ingest.

Liveness is always judged on the SERVER clock (last_heartbeat_at), never on the
logger-reported timestamp — a Pi with a skewed clock must not look alive or dead
incorrectly.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import SiteScope, get_current_user, get_site_scope, require_roles
from app.core.db import get_db
from app.models.models import LoggerStatus, Site, User
from app.schemas.logger import LoggerEventOut, LoggerStatusOut
from app.utils.device_auth import verify_device_token

router = APIRouter()

_STATUS_FIELDS = (
    "logger_version", "uptime_s", "op_status", "ph_ok", "tss_ok", "debit_ok",
    "cod_ok", "nh3n_ok", "consec_fail", "internet_ok", "last_send_ok_mm",
    "last_send_ok_klhk", "klhk_enabled", "buffer_depth", "daily_sent", "cpu_temp", "cpu_pct",
    "mem_pct", "disk_pct",
)
_SENSOR_OK_FIELDS = ("ph_ok", "tss_ok", "debit_ok", "cod_ok", "nh3n_ok")


@router.post("/heartbeat")
async def heartbeat(request: Request, db: AsyncSession = Depends(get_db)):
    body = await request.json()
    site, payload = await verify_device_token(body.get("token") or "", db, source="heartbeat")
    status = payload.get("status") or {}
    if not isinstance(status, dict):
        raise HTTPException(400, "Invalid data format")

    now = datetime.now(timezone.utc)
    st = (await db.execute(
        select(LoggerStatus).where(LoggerStatus.site_id == site.id).limit(1)
    )).scalars().first()
    if st is None:
        st = LoggerStatus(site_id=site.id, state="alive", state_since=now)
        db.add(st)
    was_down = st.state == "down"

    for f in _STATUS_FIELDS:
        if f in status:
            setattr(st, f, status[f])
    st.last_heartbeat_at = now

    # Remember when a sensor FIRST started failing; the alarm logic measures
    # duration from here, so a continuing failure must not reset it.
    any_failed = any(getattr(st, f) is False for f in _SENSOR_OK_FIELDS)
    sensors_recovered = bool(st.sensor_fail_since) and not any_failed
    if any_failed:
        if st.sensor_fail_since is None:
            st.sensor_fail_since = now
    else:
        st.sensor_fail_since = None

    # The same for the two send targets: the diagnosis says "gagal sejak" from
    # the first failed send, so a continuing failure keeps its start time.
    for flag, since_attr in (("last_send_ok_mm", "mm_fail_since"),
                             ("last_send_ok_klhk", "klhk_fail_since")):
        value = status.get(flag)
        if value is False and getattr(st, since_attr) is None:
            setattr(st, since_attr, now)
        elif value is True:
            setattr(st, since_attr, None)

    if was_down:
        st.state = "alive"
        st.state_since = now
    await db.commit()

    if was_down:
        from app.utils.logger_monitor import resolve_logger_down_alert
        await resolve_logger_down_alert(db, site.id, now)
    if sensors_recovered:
        from app.utils.logger_monitor import resolve_sensor_alerts
        await resolve_sensor_alerts(db, site.id, now)
    return {"ok": True, "state": st.state}


MAX_EVENT_BATCH = 200
_KNOWN_EVENT_TYPES = {
    "started", "stopping", "stopped", "sensor_fail", "sensor_recover",
    "net_down", "net_up", "send_fail", "opstatus_change", "buffer_high",
}


@router.post("/events")
async def ingest_events(request: Request, db: AsyncSession = Depends(get_db)):
    """Batch-insert logger events.

    (site_id, event_uid) is the idempotency key so a logger that re-uploads after
    a reconnect cannot create duplicates — and, crucially, so a uid emitted by a
    cloned logger at another site can never suppress this site's event. Do not
    "optimise" the lookup to event_uid alone.
    """
    from app.models.models import LoggerEvent
    from app.utils import klhk_history

    body = await request.json()
    site, payload = await verify_device_token(body.get("token") or "", db, source="events")
    events = payload.get("events")
    if not isinstance(events, list) or not events:
        raise HTTPException(400, "Invalid data format")
    if len(events) > MAX_EVENT_BATCH:
        raise HTTPException(400, f"Batch too large (max {MAX_EVENT_BATCH})")

    now = datetime.now(timezone.utc)
    uids = [e.get("event_uid") for e in events if e.get("event_uid")]
    seen = set()
    if uids:
        seen = set((await db.execute(
            select(LoggerEvent.event_uid).where(
                LoggerEvent.site_id == site.id,        # per-site scope — do not remove
                LoggerEvent.event_uid.in_(uids),
            )
        )).scalars().all())

    accepted = 0
    duplicates = 0
    packages = []
    for e in events:
        uid = e.get("event_uid")
        etype = e.get("type")
        if not uid or not etype:
            continue
        if uid in seen:
            duplicates += 1
            continue
        # A KLHK package has its own history, hourly and per package; one that
        # cannot be read is kept below like any other unknown event.
        package = klhk_history.parse(e) if etype == klhk_history.EVENT_TYPE else None
        if package:
            packages.append(package)
            seen.add(uid)
            accepted += 1
            continue
        try:
            ts = datetime.fromtimestamp(int(e.get("ts") or 0), tz=timezone.utc)
        except (TypeError, ValueError, OSError, OverflowError):
            ts = now
        db.add(LoggerEvent(
            site_id=site.id, event_uid=uid,
            # Unknown types are stored, never dropped: losing an audit record is
            # worse than storing one we don't yet have a label for.
            type=etype if etype in _KNOWN_EVENT_TYPES else "unknown",
            ts=ts, received_at=now,
            severity=e.get("severity") or "info",
            detail=e.get("detail"),
        ))
        seen.add(uid)   # also guards duplicates inside the same batch
        accepted += 1
    await klhk_history.store(db, site.id, packages)
    await db.commit()
    return {"ok": True, "accepted": accepted, "duplicates": duplicates}


# ── Web-facing read endpoints (the account's own sites) ────────────────


@router.get("/status", response_model=list[LoggerStatusOut])
async def list_logger_status(
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    q = select(LoggerStatus, Site).join(Site, Site.id == LoggerStatus.site_id).where(scope.only(Site.id))

    now = datetime.now(timezone.utc)
    out = []
    for st, site in (await db.execute(q)).all():
        last = st.last_heartbeat_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)   # MySQL returns naive UTC
        mins = None if last is None else round((now - last).total_seconds() / 60, 2)
        out.append(LoggerStatusOut(
            site_id=site.id, site_uid=site.uid, site_name=site.name,
            state=st.state, state_since=st.state_since,
            last_heartbeat_at=st.last_heartbeat_at, minutes_since_heartbeat=mins,
            **{f: getattr(st, f) for f in _STATUS_FIELDS},
        ))
    return out


@router.get("/events")
async def list_logger_events(
    site_uid: str | None = Query(default=None),
    type: str | None = Query(default=None),
    severity: str | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    limit: int = Query(default=50, le=200),
    page: int | None = Query(default=None, ge=1),
    per_page: int = Query(default=50, le=200),
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    """Bare list when `page` is absent; {items,total,page,per_page} when given."""
    from app.models.models import LoggerEvent

    empty = {"items": [], "total": 0, "page": page, "per_page": per_page} if page else []
    conds = [scope.only(LoggerEvent.site_id)]
    if site_uid:
        s = (await db.execute(select(Site).where(Site.uid == site_uid))).scalars().first()
        if not s:
            return empty
        conds.append(LoggerEvent.site_id == s.id)
    if type:
        conds.append(LoggerEvent.type == type)
    if severity:
        conds.append(LoggerEvent.severity == severity)
    if date_from:
        conds.append(LoggerEvent.ts >= date_from)
    if date_to:
        conds.append(LoggerEvent.ts < date_to)

    base = (select(LoggerEvent, Site).join(Site, Site.id == LoggerEvent.site_id)
            .where(*conds).order_by(LoggerEvent.ts.desc()))

    def _out(ev, site):
        return LoggerEventOut(
            id=ev.id, site_id=site.id, site_uid=site.uid, site_name=site.name,
            event_uid=ev.event_uid, type=ev.type, ts=ev.ts, received_at=ev.received_at,
            severity=ev.severity, detail=ev.detail,
        )

    if page is None:
        rows = (await db.execute(base.limit(limit))).all()
        return [_out(ev, site) for ev, site in rows]

    total = (await db.execute(select(func.count(LoggerEvent.id)).where(*conds))).scalar_one()
    rows = (await db.execute(base.offset((page - 1) * per_page).limit(per_page))).all()
    return {"items": [_out(ev, site) for ev, site in rows],
            "total": total, "page": page, "per_page": per_page}


# ── Diagnosis (logger-diagnosis spec, Bagian 3) ─────────────────────────


@router.get("/diagnosis")
async def logger_diagnosis(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    """One row per active site in scope, worst first; content cut per role."""
    from app.utils import logger_diagnosis as rules
    from app.utils.logger_incidents import diagnose_or_unknown, load_site_inputs

    now = datetime.now(timezone.utc)
    rows = [rules.cut_for_role(diagnose_or_unknown(inp, now), user._role)
            for inp in await load_site_inputs(db, now) if scope.allows(inp.site_id)]
    rows.sort(key=rules.sort_key)
    return rows


@router.get("/incidents")
async def list_logger_incidents(
    site_uid: str | None = Query(default=None),
    days: int = Query(default=30, ge=1, le=90),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    """Incidents overlapping the last `days` days (open ones always), newest first."""
    from app.models.models import LoggerIncident
    from app.utils.logger_diagnosis import iso, utc

    now = datetime.now(timezone.utc)
    q = (select(LoggerIncident, Site).join(Site, Site.id == LoggerIncident.site_id)
         .where(or_(LoggerIncident.ended_at.is_(None), LoggerIncident.ended_at >= now - timedelta(days=days)))
         .where(Site.is_active == True, scope.only(Site.id)))
    if site_uid:
        q = q.where(Site.uid == site_uid)
    out = []
    for inc, site in (await db.execute(q.order_by(LoggerIncident.started_at.desc()).limit(1000))).all():
        start, end = utc(inc.started_at), utc(inc.ended_at)
        item = {
            "id": inc.id, "site_uid": site.uid, "site_name": site.name, "kind": inc.kind,
            "started_at": iso(start), "ended_at": iso(end),
            "duration_min": round(((end or now) - start).total_seconds() / 60),
            "cause": inc.cause, "cause_detail": inc.cause_detail,
            "data_expected": inc.data_expected, "data_recovered": inc.data_recovered,
        }
        if user._role == "admin":
            item["evidence"] = inc.evidence
        out.append(item)
    return out


@router.get("/klhk")
async def list_klhk_deliveries(
    site_uid: str = Query(...),
    days: int = Query(default=30, ge=1, le=92),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    """The packages with readings of the last `days` days, newest first.

    `enabled`: whether the logger sends to KLHK; None: its program does not say.
    `since`: the first package ever told, so older days are unknown, not missed."""
    from app.models.models import KlhkDelivery
    from app.utils.klhk_history import delivery_out
    from app.utils.logger_diagnosis import iso, utc

    site = (await db.execute(select(Site).where(Site.uid == site_uid, scope.only(Site.id)))).scalars().first()
    if site is None:
        raise HTTPException(404, "Site not found")
    of_site = KlhkDelivery.site_id == site.id
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = (await db.execute(select(KlhkDelivery).where(of_site, KlhkDelivery.data_to >= since)
                             .order_by(KlhkDelivery.data_from.desc()))).scalars().all()
    return {
        "enabled": await db.scalar(select(LoggerStatus.klhk_enabled).where(LoggerStatus.site_id == site.id)),
        "since": iso(utc(await db.scalar(select(func.min(KlhkDelivery.data_from)).where(of_site)))),
        "items": [delivery_out(row, with_info=user._role == "admin") for row in rows],
    }


@router.get("/rejections")
async def list_device_rejections(
    db: AsyncSession = Depends(get_db),
    _admin: User = Depends(require_roles("admin")),
):
    """Refused device requests of the last 7 days (newest 200), uids without a site included."""
    from app.models.models import DeviceRejection
    from app.utils.logger_diagnosis import iso

    since = datetime.now(timezone.utc) - timedelta(days=7)
    q = (select(DeviceRejection, Site).outerjoin(Site, Site.id == DeviceRejection.site_id)
         .where(DeviceRejection.last_at >= since).order_by(DeviceRejection.last_at.desc()).limit(200))
    return [{
        "uid": r.uid, "site_uid": site.uid if site else None, "site_name": site.name if site else None,
        "source": r.source, "reason": r.reason, "count": r.count,
        "first_at": iso(r.first_at), "last_at": iso(r.last_at), "last_detail": r.last_detail,
    } for r, site in (await db.execute(q)).all()]
