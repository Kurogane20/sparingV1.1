from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import case, false, func, or_, select
from datetime import datetime, timezone
from typing import Literal

from app.core.db import get_db
from app.api.deps import get_current_user, get_viewer_site_uids, require_roles
from app.models.models import Alert, Site, User
from app.schemas.alert import AlertOut, AlertCountOut, AlertActionIn

router = APIRouter()


OFFLINE_FIELD = "device_offline"   # raised by check_offline_devices with category "compliance"
STATUSES = ("active", "acknowledged", "resolved")
# What an alarm is about, as the Alarm page sorts them. An offline site is a device
# matter although its row says "compliance", so it never counts as a limit breach.
KIND_CONDITIONS = {
    "compliance": lambda: (Alert.category == "compliance", Alert.field != OFFLINE_FIELD),
    "data_quality": lambda: (Alert.category == "data_quality",),
    "device": lambda: (or_(Alert.category == "logger", Alert.field == OFFLINE_FIELD),),
}


async def _alerts_out(alerts: list[Alert], db: AsyncSession) -> list[AlertOut]:
    """Rows with their site and the person who followed up, two lookups per call."""
    site_ids = {a.site_id for a in alerts}
    user_ids = {a.followup_by_user_id for a in alerts if a.followup_by_user_id}
    sites, names = {}, {}
    if site_ids:
        sites = {s.id: s for s in (await db.execute(select(Site).where(Site.id.in_(site_ids)))).scalars()}
    if user_ids:
        names = dict((await db.execute(select(User.id, User.name).where(User.id.in_(user_ids)))).tuples().all())
    out = []
    for alert in alerts:
        site = sites.get(alert.site_id)
        out.append(AlertOut(
            id=alert.id,
            site_id=alert.site_id,
            site_uid=site.uid if site else "",
            site_name=site.name if site else "",
            site_timezone=(site.timezone if site else None) or "Asia/Jakarta",
            device_uid=alert.device_uid,
            field=alert.field,
            value=alert.value,
            threshold_type=alert.threshold_type,
            status=alert.status,
            triggered_at=alert.triggered_at,
            acknowledged_at=alert.acknowledged_at,
            acknowledged_by_user_id=alert.acknowledged_by_user_id,
            category=getattr(alert, "category", "compliance"),
            anomaly_type=alert.anomaly_type,
            detail=alert.detail,
            followup_note=alert.followup_note,
            followup_by_name=names.get(alert.followup_by_user_id),
            followup_at=alert.followup_at,
            resolved_at=alert.resolved_at,
        ))
    return out


async def _open_alert(alert_id: int, db: AsyncSession) -> Alert:
    """The alert to act on. One that already ended (often on its own, while the
    page still showed it as active) stays as it was closed."""
    alert = (await db.execute(select(Alert).where(Alert.id == alert_id))).scalar_one_or_none()
    if not alert:
        raise HTTPException(404, "Alert not found")
    if alert.status == "resolved":
        raise HTTPException(409, "Alarm ini sudah selesai.")
    return alert


@router.get("/count", response_model=AlertCountOut)
async def get_alert_count(
    status: str = Query(default="active"),
    site_uid: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    viewer_uids: list[str] = Depends(get_viewer_site_uids),
):
    stmt = select(func.count(Alert.id)).where(Alert.status == status)
    if user._role == "viewer":
        if not viewer_uids:
            return AlertCountOut(count=0)
        if site_uid and site_uid not in viewer_uids:
            return AlertCountOut(count=0)
        site_ids_result = await db.execute(
            select(Site.id).where(Site.uid.in_(viewer_uids))
        )
        site_ids = list(site_ids_result.scalars().all())
        stmt = stmt.where(Alert.site_id.in_(site_ids))
    if site_uid:
        # Scope the count to a single site (e.g. the dashboard's selected UID).
        site = (await db.execute(select(Site).where(Site.uid == site_uid))).scalar_one_or_none()
        if not site:
            return AlertCountOut(count=0)
        stmt = stmt.where(Alert.site_id == site.id)
    result = await db.execute(stmt)
    return AlertCountOut(count=result.scalar_one() or 0)


@router.get("")
async def list_alerts(
    status: str = Query(default="active"),
    site_uid: str | None = Query(default=None),
    category: str | None = Query(default=None),
    kind: Literal["compliance", "data_quality", "device"] | None = Query(default=None),
    sort: Literal["newest", "severity"] = Query(default="newest"),
    threshold_type: str | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    limit: int = Query(default=20, le=100),
    page: int | None = Query(default=None, ge=1),
    per_page: int = Query(default=20, le=100),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    viewer_uids: list[str] = Depends(get_viewer_site_uids),
):
    """Bare list (existing behavior) when `page` is absent; {items,total,counts,page,per_page}
    wrapper when `page` is given (Alarm page). Filters are additive; `counts` tells how many
    alerts each status holds under the same filters."""
    conds = []   # everything but the status
    if category:
        conds.append(Alert.category == category)
    if kind:
        conds.extend(KIND_CONDITIONS[kind]())
    if threshold_type:
        conds.append(Alert.threshold_type == threshold_type)
    if date_from:
        conds.append(Alert.triggered_at >= date_from)
    if date_to:
        conds.append(Alert.triggered_at < date_to)

    if user._role == "viewer":
        if not viewer_uids:
            empty = {"items": [], "total": 0, "counts": dict.fromkeys(STATUSES, 0), "page": page, "per_page": per_page}
            return empty if page else []
        if site_uid and site_uid not in viewer_uids:
            raise HTTPException(403, "Forbidden")

    if site_uid:
        site_result = await db.execute(select(Site).where(Site.uid == site_uid))
        site = site_result.scalar_one_or_none()
        # An unknown site has no alerts; dropping the filter would list every site's.
        conds.append(Alert.site_id == site.id if site else false())
    elif user._role == "viewer":
        site_ids_result = await db.execute(select(Site.id).where(Site.uid.in_(viewer_uids)))
        conds.append(Alert.site_id.in_(list(site_ids_result.scalars().all())))

    chosen = conds if status == "all" else [*conds, Alert.status == status]
    order = [Alert.triggered_at.desc(), Alert.id.desc()]
    if sort == "severity":
        order.insert(0, case((Alert.threshold_type == "danger", 0), else_=1))
    stmt = select(Alert).where(*chosen).order_by(*order)

    if page is None:
        return await _alerts_out((await db.execute(stmt.limit(limit))).scalars().all(), db)

    by_status = dict((await db.execute(
        select(Alert.status, func.count(Alert.id)).where(*conds).group_by(Alert.status))).tuples().all())
    rows = (await db.execute(stmt.offset((page - 1) * per_page).limit(per_page))).scalars().all()
    return {
        "items": await _alerts_out(rows, db),
        "total": sum(by_status.values()) if status == "all" else by_status.get(status, 0),
        "counts": {name: by_status.get(name, 0) for name in STATUSES},
        "page": page,
        "per_page": per_page,
    }


@router.get("/{alert_id}", response_model=AlertOut)
async def get_alert(
    alert_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
    viewer_uids: list[str] = Depends(get_viewer_site_uids),
):
    """One alert, for a link to it. A viewer's other sites do not exist for them."""
    alert = (await db.execute(select(Alert).where(Alert.id == alert_id))).scalar_one_or_none()
    out = (await _alerts_out([alert], db))[0] if alert else None
    if out is None or (user._role == "viewer" and out.site_uid not in viewer_uids):
        raise HTTPException(404, "Alert not found")
    return out


@router.patch("/{alert_id}/acknowledge")
async def acknowledge_alert(
    alert_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    alert = await _open_alert(alert_id, db)
    alert.status = "acknowledged"
    alert.acknowledged_at = datetime.now(timezone.utc)
    alert.acknowledged_by_user_id = user.id
    await db.commit()
    return {"ok": True}


@router.patch("/{alert_id}/resolve")
async def resolve_alert(
    alert_id: int,
    body: AlertActionIn | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    """Close an alert. A follow-up note is mandatory (SOP: no closure without a record)."""
    note = ((body.note if body else None) or "").strip()
    if not note:
        raise HTTPException(400, "Catatan tindak lanjut wajib diisi")
    alert = await _open_alert(alert_id, db)
    now = datetime.now(timezone.utc)
    alert.status = "resolved"
    alert.resolved_at = now
    alert.followup_note = note
    alert.followup_by_user_id = user.id
    if alert.followup_at is None:
        alert.followup_at = now
    await db.commit()
    return {"ok": True}


@router.patch("/{alert_id}/followup")
async def followup_alert(
    alert_id: int,
    body: AlertActionIn | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    """Mark an alert as being worked on (Dalam tindak lanjut). Note optional at this stage."""
    alert = await _open_alert(alert_id, db)
    now = datetime.now(timezone.utc)
    alert.status = "acknowledged"
    alert.acknowledged_at = now
    alert.followup_at = now
    alert.followup_by_user_id = user.id
    if body and body.note and body.note.strip():
        alert.followup_note = body.note.strip()
    await db.commit()
    return {"ok": True}
