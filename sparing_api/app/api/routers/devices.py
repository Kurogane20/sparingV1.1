from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_
from app.core.db import get_db
from app.api.deps import SiteScope, get_current_user, get_site_scope, require_roles
from app.models.models import Site, SensorDevice, SensorData, MaintenanceLog, User
from app.schemas.device import (
    DeviceCreate, DeviceDue, DeviceOut, DeviceUpdate, MaintenanceLogCreate, MaintenanceLogOut,
)
from app.utils.time import as_utc

router = APIRouter()


async def _get_device(id: int, db: AsyncSession, scope: SiteScope) -> SensorDevice:
    device = (await db.execute(select(SensorDevice).where(SensorDevice.id == id))).scalar_one_or_none()
    if not device or device.site_id is None:   # its site is gone
        raise HTTPException(404, "Not found")
    scope.check(device.site_id)
    return device


async def _sends_data(device: SensorDevice, db: AsyncSession) -> bool:
    """True for the logger itself: readings arrive under its id."""
    found = select(SensorData.id).where(SensorData.device_id == device.id).limit(1)
    return (await db.execute(found)).first() is not None


async def _check_free(db: AsyncSession, site_id: int, own_id: int | None, field: str | None, values: dict) -> None:
    """One sensor in use per parameter, and no two loggers that go by the same id."""
    others = select(SensorDevice.id).where(SensorDevice.site_id == site_id, SensorDevice.id != (own_id or 0))
    if field:
        if values["is_active"] and (await db.execute(
                others.where(SensorDevice.field == field, SensorDevice.is_active.is_(True)))).first():
            raise HTTPException(409, "This sensor is already registered")
        return
    ids = {values["name"], values["serial_no"]} - {None}
    if (await db.execute(others.where(
            SensorDevice.field.is_(None), or_(SensorDevice.name.in_(ids), SensorDevice.serial_no.in_(ids))))).first():
        raise HTTPException(409, "This name or serial number is already in use")


async def _devices_out(devices: list[SensorDevice], db: AsyncSession) -> list[DeviceOut]:
    ids = [device.id for device in devices]
    uids = dict((await db.execute(
        select(Site.id, Site.uid).where(Site.id.in_({device.site_id for device in devices})))).all())
    records: dict[int, int] = {}
    latest: dict[tuple[int, str], tuple] = {}   # oldest first, so the newest of each kind stays
    for device_id, kind, done, due in (await db.execute(
            select(MaintenanceLog.device_id, MaintenanceLog.type, MaintenanceLog.performed_at, MaintenanceLog.next_due_at)
            .where(MaintenanceLog.device_id.in_(ids)).order_by(MaintenanceLog.performed_at, MaintenanceLog.id))).all():
        records[device_id] = records.get(device_id, 0) + 1
        latest[device_id, kind] = (done, due)
    return [DeviceOut(
        id=d.id, site_id=d.site_id, site_uid=uids[d.site_id], name=d.name, field=d.field, modbus_addr=d.modbus_addr,
        model=d.model, serial_no=d.serial_no, is_active=d.is_active, sends_data=await _sends_data(d, db),
        records=records.get(d.id, 0),
        last_done={kind: done for (device_id, kind), (done, _) in latest.items() if device_id == d.id},
        # Only the newest record of a kind sets the next date: work that was done cancels the older one.
        due=sorted((DeviceDue(type=kind, at=due) for (device_id, kind), (_, due) in latest.items()
                    if device_id == d.id and due is not None), key=lambda item: item.at),
    ) for d in devices]


@router.post("", dependencies=[Depends(require_roles("admin","operator"))])
async def create_device(data: DeviceCreate, db: AsyncSession = Depends(get_db),
                        scope: SiteScope = Depends(get_site_scope)):
    res = await db.execute(select(Site).where(Site.uid==data.site_uid))
    site = res.scalar_one_or_none()
    if not site:
        raise HTTPException(400, "Invalid site_uid")
    scope.check(site.id)
    values = data.model_dump(exclude={"site_uid"})
    await _check_free(db, site.id, None, data.field, values)
    d = SensorDevice(site_id=site.id, **values)
    db.add(d); await db.commit(); await db.refresh(d)
    return {"ok": True, "id": d.id}

@router.get("", response_model=list[DeviceOut])
async def list_devices(site_uid: str | None = None, db: AsyncSession = Depends(get_db), scope: SiteScope = Depends(get_site_scope)):
    """What is installed, with the newest record of each kind of work and the next dates."""
    # A deleted site may have left its logger behind: that one is installed nowhere.
    stmt = select(SensorDevice).where(SensorDevice.site_id.is_not(None), scope.only(SensorDevice.site_id))
    if site_uid:
        res = await db.execute(select(Site).where(Site.uid==site_uid))
        site = res.scalar_one_or_none()
        if not site:
            return []
        stmt = stmt.where(SensorDevice.site_id==site.id)
    res = await db.execute(stmt.order_by(SensorDevice.id.desc()))
    return await _devices_out(list(res.scalars().all()), db)


def _log_out(log: MaintenanceLog, device: SensorDevice, performer: str | None) -> MaintenanceLogOut:
    return MaintenanceLogOut(
        id=log.id,
        device_id=log.device_id,
        device_name=device.name,
        type=log.type,
        notes=log.notes,
        performed_by_user_id=log.performed_by_user_id,
        performed_by_name=performer,
        performed_at=log.performed_at,
        next_due_at=log.next_due_at,
        field=log.field,
        before_value=log.before_value,
        after_value=log.after_value,
        offset=log.offset,
        created_at=log.created_at,
    )


# Before /{id}: "maintenance" is not a device id.
@router.get("/maintenance", response_model=list[MaintenanceLogOut])
async def list_maintenance_logs(site_uid: str, db: AsyncSession = Depends(get_db),
                                scope: SiteScope = Depends(get_site_scope)):
    """All maintenance done at a site, the newest first."""
    site = (await db.execute(select(Site).where(Site.uid == site_uid))).scalar_one_or_none()
    if not site:
        raise HTTPException(404, "Site not found")
    scope.check(site.id)
    rows = await db.execute(
        select(MaintenanceLog, SensorDevice, User.name)
        .join(SensorDevice, SensorDevice.id == MaintenanceLog.device_id)
        .outerjoin(User, User.id == MaintenanceLog.performed_by_user_id)
        .where(SensorDevice.site_id == site.id)
        .order_by(MaintenanceLog.performed_at.desc(), MaintenanceLog.id.desc())
    )
    return [_log_out(*row) for row in rows.all()]


@router.get("/{id}", response_model=DeviceOut)
async def get_device(id: int, db: AsyncSession = Depends(get_db), scope: SiteScope = Depends(get_site_scope)):
    return (await _devices_out([await _get_device(id, db, scope)], db))[0]

@router.patch("/{id}", dependencies=[Depends(require_roles("admin","operator"))])
async def update_device(id: int, data: DeviceUpdate, db: AsyncSession = Depends(get_db),
                        scope: SiteScope = Depends(get_site_scope)):
    d = await _get_device(id, db, scope)
    changes = data.model_dump(exclude_unset=True)
    values = {key: changes.get(key, getattr(d, key)) for key in ("name", "serial_no", "is_active")}
    # Its readings are matched by this id: with another one the next send would start a second logger.
    if (values["serial_no"] or values["name"]) != (d.serial_no or d.name) and await _sends_data(d, db):
        raise HTTPException(409, "The logger sends its data under this id")
    await _check_free(db, d.site_id, d.id, d.field, values)
    for k,v in changes.items():
        setattr(d, k, v)
    await db.commit()
    return {"ok": True}

@router.delete("/{id}", dependencies=[Depends(require_roles("admin"))])
async def delete_device(id: int, db: AsyncSession = Depends(get_db)):
    """Only an entry made by mistake. One with readings or records can be made inactive instead."""
    res = await db.execute(select(SensorDevice).where(SensorDevice.id==id))
    d = res.scalar_one_or_none()
    if not d:
        raise HTTPException(404, "Not found")
    if await _sends_data(d, db):
        raise HTTPException(409, "Device has readings")
    if (await db.execute(select(MaintenanceLog.id).where(MaintenanceLog.device_id == d.id).limit(1))).first():
        raise HTTPException(409, "Device has maintenance records")
    await db.delete(d)
    await db.commit()
    return {"ok": True}


@router.post("/{id}/maintenance", response_model=MaintenanceLogOut,
             dependencies=[Depends(require_roles("admin", "operator"))])
async def add_maintenance_log(
    id: int,
    data: MaintenanceLogCreate,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
    scope: SiteScope = Depends(get_site_scope),
):
    device = await _get_device(id, db, scope)
    now = datetime.now(timezone.utc)
    done, due = as_utc(data.performed_at), as_utc(data.next_due_at)
    if done > now + timedelta(days=1):   # a day of room for clocks and time zones
        raise HTTPException(422, "Maintenance is recorded after it was done")
    if due is not None and due <= done:
        raise HTTPException(422, "The next date must be after this one")

    # Derive the offset from before/after when the caller didn't supply one.
    offset = data.offset
    if offset is None and data.before_value is not None and data.after_value is not None:
        offset = data.after_value - data.before_value

    log = MaintenanceLog(
        device_id=id,
        type=data.type,
        notes=data.notes,
        performed_by_user_id=user.id,
        performed_at=done,
        next_due_at=due,
        field=device.field or data.field,
        before_value=data.before_value,
        after_value=data.after_value,
        offset=offset,
        created_at=now,
    )
    db.add(log)
    await db.commit()
    await db.refresh(log)
    return _log_out(log, device, user.name)


@router.delete("/{id}/maintenance/{log_id}",
               dependencies=[Depends(require_roles("admin", "operator"))])
async def delete_maintenance_log(
    id: int,
    log_id: int,
    db: AsyncSession = Depends(get_db),
    scope: SiteScope = Depends(get_site_scope),
):
    await _get_device(id, db, scope)
    log = (await db.execute(
        select(MaintenanceLog).where(
            MaintenanceLog.id == log_id,
            MaintenanceLog.device_id == id,
        )
    )).scalar_one_or_none()
    if not log:
        raise HTTPException(404, "Log not found")
    await db.delete(log)
    await db.commit()
    return {"ok": True}
