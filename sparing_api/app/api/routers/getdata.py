from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, insert
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
import asyncio
from datetime import datetime, timezone
from fastapi.responses import PlainTextResponse

from app.core.config import settings as _settings
from app.core.db import get_db
from app.models.models import Site, SensorData, IngestLog, SensorDevice
from app.utils.alert_engine import trigger_alerts
from app.utils.anomaly_engine import detect_realtime
from app.utils.device_auth import rejected, verify_device_token
from app.utils.time import as_utc

router = APIRouter()


def _global_secret() -> str:
    return _settings.getdata_secret


def _num(d: dict, keys: tuple, lo=None, hi=None):
    """Extract a numeric field by any of `keys` (first non-None wins).

    Returns (value_or_None, dropped: bool). Non-numeric or physically-impossible
    (outside [lo, hi]) values are DROPPED to None rather than rejecting the whole
    batch — a single bad reading must not discard the other valid ones.
    Uses `is not None` so a legitimate 0 is not mistaken for missing."""
    raw = None
    for k in keys:
        if d.get(k) is not None:
            raw = d[k]
            break
    if raw is None:
        return None, False
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None, True
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        return None, True
    return v, False

WATER_PARAM_KEYS = (("pH", "ph"), ("tss", "TSS"), ("cod", "COD"),
                    ("debit", "Debit"), ("nh3n", "NH3N", "nh3N"))
OP_STATUS_SENTINELS = (-1, -2, -3)

# Hard sanity bounds applied at INGEST — deliberately WIDER than the anomaly
# engine's PLAUSIBLE_RANGES (app/utils/anomaly_engine.py). These reject only
# physically-impossible garbage (sensor fault codes like 99999, stuck-high
# registers), so a high-but-real reading still lands in the DB and the anomaly
# engine can flag it as "implausible". Keep the two concerns separate: this is
# corruption rejection, not the plausible-operating-range judgment.
SANITY_BOUNDS = {
    "ph":      (0.0, 14.0),      # physical pH scale
    "tss":     (0.0, 100_000.0),
    "cod":     (0.0, 100_000.0),
    "nh3n":    (0.0, 10_000.0),
    "debit":   (0.0, 100_000.0),
    "voltage": (0.0, 1_000.0),
    "current": (0.0, 1_000.0),
    "temp":    (-50.0, 150.0),
}


def _sentinel_status(d: dict) -> int | None:
    """Return the operational-status code when EVERY present water parameter
    carries the same negative sentinel, else None. Partial negatives are not a
    status row — they fall through to _num()'s impossible-value handling."""
    seen = set()
    for keys in WATER_PARAM_KEYS:
        raw = next((d[k] for k in keys if d.get(k) is not None), None)
        if raw is None:
            continue
        try:
            v = float(raw)
        except (TypeError, ValueError):
            return None
        if v not in OP_STATUS_SENTINELS:
            return None
        seen.add(int(v))
    return seen.pop() if len(seen) == 1 else None


async def _insert_ignore_duplicates(db: AsyncSession, rows: list[dict]) -> None:
    """Bulk-insert readings, silently skipping any that collide on the unique
    (site_id, ts) key. A device re-sending the same burst (retry) must not create
    duplicate rows — the first write wins, later copies are dropped at the DB.

    Dialect-aware: MySQL uses INSERT IGNORE, SQLite (tests) uses ON CONFLICT DO
    NOTHING; both key on uq_sensor_data_site_ts."""
    dialect = db.bind.dialect.name if db.bind is not None else db.get_bind().dialect.name
    if dialect == "mysql":
        stmt = mysql_insert(SensorData).values(rows).prefix_with("IGNORE")
    elif dialect == "sqlite":
        stmt = sqlite_insert(SensorData).values(rows).on_conflict_do_nothing(
            index_elements=["site_id", "ts"]
        )
    else:  # pragma: no cover - other backends fall back to a plain insert
        stmt = insert(SensorData).values(rows)
    await db.execute(stmt)


@router.get("/api/get-key", response_class=PlainTextResponse)
async def get_key(uid: str | None = None, db: AsyncSession = Depends(get_db)):
    if not uid:
        return _global_secret()
    site = (await db.execute(select(Site).where(Site.uid == uid))).scalar_one_or_none()
    if not site:
        # A Pi still on the default uid (admin-LOG) shows up on the Logger page.
        raise rejected(404, "Site not found", "unknown_uid", "get-key", uid)
    return site.device_secret or _global_secret()

@router.post("/api/post-data")
async def post_data(request: Request, db: AsyncSession = Depends(get_db)):
    body = await request.json()
    site, decode = await verify_device_token(body.get("token"), db, source="post-data")
    uid = site.uid

    device_id_str = decode.get("device_id")  # Device identifier string like "DEVICE-001"
    data = decode.get("data")

    if not isinstance(data, list) or len(data) == 0 or len(data) > 30:
        raise rejected(400, "Invalid data format", "bad_data", "post-data", uid, decode)
    
    # Lookup device by serial_no or name if device_id is provided
    # Auto-provision device if it doesn't exist
    device_db_id = None
    if device_id_str:
        # A twin must not stop the data: the oldest entry is the one with the readings.
        device = (await db.execute(
            select(SensorDevice).where(
                SensorDevice.site_id == site.id,
                SensorDevice.field.is_(None),
                (SensorDevice.serial_no == device_id_str) | (SensorDevice.name == device_id_str)
            ).order_by(SensorDevice.id).limit(1)
        )).scalar_one_or_none()
        
        if device:
            device_db_id = device.id
        else:
            # Auto-create device if not exists
            new_device = SensorDevice(
                site_id=site.id,
                name=device_id_str,
                serial_no=device_id_str,
                model="Auto-provisioned",
                modbus_addr=1,
                is_active=True
            )
            db.add(new_device)
            await db.flush()  # Get the ID without committing
            device_db_id = new_device.id
    
    rows = []
    dropped = 0  # count of impossible/non-numeric field values quietly discarded
    now = datetime.now(timezone.utc)

    for d in data:
        # Parse timestamp — fall back to ingest time when the device omits it
        # (epoch 0 would otherwise date the reading 1970 and poison the
        # anomaly-detection windows)
        try:
            epoch = int(d.get("datetime", 0))
        except (TypeError, ValueError):
            epoch = 0
        ts = datetime.fromtimestamp(epoch, tz=timezone.utc) if epoch > 0 else now

        # Physically-impossible values are dropped (set None), not rejected, so
        # one bad field never discards the other valid readings in the batch.
        # But when EVERY present water parameter carries the SAME KLHK negative
        # sentinel (-1 stopped, -2 calibration, -3 malfunction), that's an
        # operational-status row, not a reading: params stay NULL and the code
        # is preserved in op_status instead of being silently dropped.
        voltage, dp = _num(d, ("voltage", "Voltage"), *SANITY_BOUNDS["voltage"]); dropped += dp
        current, dp = _num(d, ("current", "Current"), *SANITY_BOUNDS["current"]); dropped += dp
        temp,    dp = _num(d, ("temp", "temperature", "Temperature"), *SANITY_BOUNDS["temp"]); dropped += dp

        op_status = _sentinel_status(d)
        if op_status is not None:
            ph = cod = tss = debit = nh3n = None
        else:
            ph,    dp = _num(d, ("pH", "ph"), *SANITY_BOUNDS["ph"]);          dropped += dp
            cod,   dp = _num(d, ("cod", "COD"), *SANITY_BOUNDS["cod"]);       dropped += dp
            tss,   dp = _num(d, ("tss", "TSS"), *SANITY_BOUNDS["tss"]);       dropped += dp
            debit, dp = _num(d, ("debit", "Debit"), *SANITY_BOUNDS["debit"]); dropped += dp
            nh3n,  dp = _num(d, ("nh3n", "NH3N", "nh3N"), *SANITY_BOUNDS["nh3n"]); dropped += dp

        rows.append({
            "site_id": site.id,
            "device_id": device_db_id,
            "device_uid": device_id_str,  # Store device identifier string directly
            "ts": ts,
            "ph": ph,
            "cod": cod,
            "tss": tss,
            "debit": debit,
            "voltage": voltage,
            "current": current,
            "nh3n": nh3n,
            "temp": temp,
            "op_status": op_status,
            "created_at": now,
            "ingest_source": "getdata",
            "payload": None
        })
    
    if dropped:
        from app.core.logging import logger
        logger.warning(f"getdata: dropped {dropped} impossible/non-numeric value(s) for site {uid}")

    if rows:
        submitted_ts = [row["ts"] for row in rows]
        existing_ts = {
            as_utc(ts)
            for ts in (await db.execute(
                select(SensorData.ts).where(
                    SensorData.site_id == site.id,
                    SensorData.ts.in_(submitted_ts),
                )
            )).scalars()
        }
        accepted_rows = []
        accepted_ts = set()
        for row in rows:
            row_ts = as_utc(row["ts"])
            if row_ts in existing_ts or row_ts in accepted_ts:
                continue
            accepted_rows.append({**row, "ts": row_ts})
            accepted_ts.add(row_ts)

        if accepted_rows:
            await _insert_ignore_duplicates(db, accepted_rows)
        site.last_ingest_at = datetime.now(timezone.utc)
        db.add(IngestLog(
            source_ip=(request.client.host if request.client else None),
            api_key_or_user_id="getdata",
            status="ok" if dropped == 0 else "partial",
        ))
        await db.commit()

        if accepted_rows:
            newest_row = max(accepted_rows, key=lambda row: row["ts"])
            asyncio.create_task(trigger_alerts(
                site_id=site.id,
                site_uid=uid,
                device_uid=device_id_str,
                data=newest_row,
                measurement_ts=newest_row["ts"],
            ))
            # Anomaly detection evaluates the accepted burst only; duplicate
            # retries must not be treated as fresh samples.
            asyncio.create_task(detect_realtime(
                site_id=site.id,
                site_uid=uid,
                device_uid=device_id_str,
                readings=accepted_rows,
            ))
    
    return {"message": "Data Berhasil Disimpan", "rows": len(rows), "dropped": dropped, "uid": uid, "device_id": device_id_str}

