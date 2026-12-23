from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from datetime import datetime
from typing import List
from app.core.db import get_db
from app.api.deps import get_current_user, get_viewer_site_uids
from app.models.models import Site, SensorData, SensorDevice
from app.schemas.data import DataOut, DataPage
from app.utils.data_history import (
    BUCKET_MINUTES, ROW_KINDS, average_breaches, averages, averages_summary, kind_clause, raw_summary, site_limits,
)
from app.utils.local_day import site_utc_offset
from app.utils.time import as_utc

router = APIRouter()

@router.get("", response_model=DataPage, response_model_exclude_unset=True)
async def list_data(
    db: AsyncSession = Depends(get_db),
    viewer_uids: List[str] = Depends(get_viewer_site_uids),
    site_uid: str | None = None,
    device_id: int | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    order: str = "desc",
    page: int = 1,
    per_page: int = 50,
    fields: str | None = None,
    interval: str = "raw",
    only: str | None = None,
    summary: bool = False,
):
    """Readings, newest first, or their averages per local hour/day.

    `only` keeps rows over the site's limits (breach), with a doubtful value
    (flagged) or an operational status (status); averages know only breach.
    `summary` adds how many rows of each kind the period holds and which fields
    carry readings, whatever `only` is. Both need a site."""
    if per_page < 1 or per_page > 500:
        raise HTTPException(400, "per_page out of range")
    if interval not in ("raw", "hourly", "daily"):
        raise HTTPException(400, "interval must be raw|hourly|daily")
    if interval != "raw" and date_from is None:
        raise HTTPException(400, "date_from wajib untuk interval agregasi")
    if only is not None and only not in (ROW_KINDS if interval == "raw" else ("breach",)):
        raise HTTPException(400, "only must be breach|flagged|status (averages: breach)")
    if (only or summary) and not site_uid:
        raise HTTPException(400, "site_uid wajib untuk only dan summary")
    # Stored times are UTC without a zone: a bound given as 11:00+08:00 must be 03:00.
    date_from, date_to = as_utc(date_from), as_utc(date_to)
    where = []
    limits, timezone_name = {}, None
    if site_uid:
        res = await db.execute(select(Site).where(Site.uid==site_uid))
        site = res.scalar_one_or_none()
        if not site:
            return {"total": 0, "page": page, "per_page": per_page, "items": []}
        if viewer_uids and site_uid not in viewer_uids:
            return {"total": 0, "page": page, "per_page": per_page, "items": []}
        where.append(SensorData.site_id == site.id)
        timezone_name = site.timezone
        if only or summary:
            limits = await site_limits(db, site.id)
    elif viewer_uids:
        # No explicit site chosen: a viewer must still be confined to their sites,
        # otherwise omitting site_uid would expose every site's data (raw or aggregated).
        allowed = (await db.execute(select(Site.id).where(Site.uid.in_(viewer_uids)))).scalars().all()
        allowed = list(allowed)
        if not allowed:
            return {"total": 0, "page": page, "per_page": per_page, "items": []}
        where.append(SensorData.site_id.in_(allowed))
    if device_id:
        where.append(SensorData.device_id == device_id)
    if date_from:
        where.append(SensorData.ts >= date_from)
    if date_to:
        where.append(SensorData.ts < date_to)
    selected = {f.strip() for f in fields.split(",") if f.strip()} if fields else None
    newest_first = order.lower() == "desc"

    if interval != "raw":
        buckets = await averages(db, where, BUCKET_MINUTES[interval], site_utc_offset(timezone_name, date_from))
        shown = [item for item in buckets if average_breaches(item, limits)] if only else buckets
        if newest_first:
            shown = shown[::-1]
        items = shown[(page - 1) * per_page: page * per_page]
        if selected:
            items = [{k: v for k, v in item.items() if k in selected or k in ("ts", "count")} for item in items]
        return {
            "total": len(shown), "page": page, "per_page": per_page, "items": items,
            **({"summary": averages_summary(buckets, limits)} if summary else {}),
        }

    shown = [*where, kind_clause(only, limits)] if only else where
    total = (await db.execute(select(func.count(SensorData.id)).where(*shown))).scalar_one()
    order_by = SensorData.ts.desc() if newest_first else SensorData.ts.asc()
    rows = (await db.execute(
        select(SensorData).where(*shown).order_by(order_by).offset((page - 1) * per_page).limit(per_page)
    )).scalars().all()

    items = []
    for r in rows:
        d = DataOut(
            id=r.id, site_id=r.site_id, device_id=r.device_id, ts=r.ts,
            ph=r.ph, tss=r.tss, debit=r.debit, nh3n=r.nh3n, cod=r.cod, temp=r.temp, rh=r.rh,
            wind_speed_kmh=r.wind_speed_kmh, wind_deg=r.wind_deg, noise=r.noise,
            co=r.co, so2=r.so2, no2=r.no2, o3=r.o3, pm25=r.pm25, pm10=r.pm10, tvoc=r.tvoc,
            voltage=r.voltage, current=r.current, quality_flag=r.quality_flag,
            quality_fields=r.quality_fields, op_status=r.op_status
        ).model_dump()
        if selected:
            d = {k:v for k,v in d.items() if k in selected or k in ("id","ts","site_id","device_id","quality_flag","quality_fields","op_status")}
        items.append(d)

    return {
        "total": total, "page": page, "per_page": per_page, "items": items,
        **({"summary": await raw_summary(db, where, limits)} if summary else {}),
    }

@router.get("/last")
async def last_record(site_uid: str, db: AsyncSession = Depends(get_db), viewer_uids: List[str] = Depends(get_viewer_site_uids)):
    res = await db.execute(select(Site).where(Site.uid==site_uid))
    site = res.scalar_one_or_none()
    if not site:
        raise HTTPException(404, "Site not found")
    if viewer_uids and site_uid not in viewer_uids:
        raise HTTPException(403, "Forbidden")
    row = (await db.execute(select(SensorData).where(SensorData.site_id==site.id).order_by(SensorData.ts.desc()).limit(1))).scalar_one_or_none()
    if not row:
        return {}
    return {
        "id": row.id, "ts": row.ts, "site_id": row.site_id, "device_id": row.device_id,
        "ph": row.ph, "tss": row.tss, "debit": row.debit, "temp": row.temp, "rh": row.rh,
        "cod": row.cod, "nh3n": row.nh3n, "voltage": row.voltage, "current": row.current,
        "wind_speed_kmh": row.wind_speed_kmh, "wind_deg": row.wind_deg, "noise": row.noise,
        "co": row.co, "so2": row.so2, "no2": row.no2, "o3": row.o3,
        "pm25": row.pm25, "pm10": row.pm10, "tvoc": row.tvoc,
        "quality_flag": row.quality_flag,
        "quality_fields": row.quality_fields,
        "op_status": row.op_status,
    }
