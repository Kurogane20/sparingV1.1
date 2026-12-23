from pydantic import BaseModel, Field
from typing import Optional, Any
from datetime import datetime
from app.schemas.common import Page

class IngestStateIn(BaseModel):
    site_uid: str
    device_id: int | None = None
    ts: datetime | None = None
    ph: float | None = None
    tss: float | None = None
    debit: float | None = None
    nh3n: float | None = None
    cod: float | None = None
    temp: float | None = None
    rh: float | None = None
    wind_speed_kmh: float | None = None
    wind_deg: float | None = None
    noise: float | None = None
    co: float | None = None
    so2: float | None = None
    no2: float | None = None
    o3: float | None = None
    pm25: float | None = None
    pm10: float | None = None
    tvoc: float | None = None
    voltage: float | None = None
    current: float | None = None
    payload: dict[str, Any] | None = None

class IngestBulkIn(BaseModel):
    bulk: list[IngestStateIn]

class DataOut(BaseModel):
    id: int
    site_id: int
    device_id: int | None = None
    ts: datetime
    ph: float | None = None
    tss: float | None = None
    debit: float | None = None
    nh3n: float | None = None
    cod: float | None = None
    temp: float | None = None
    rh: float | None = None
    wind_speed_kmh: float | None = None
    wind_deg: float | None = None
    noise: float | None = None
    co: float | None = None
    so2: float | None = None
    no2: float | None = None
    o3: float | None = None
    pm25: float | None = None
    pm10: float | None = None
    tvoc: float | None = None
    voltage: float | None = None
    current: float | None = None
    quality_flag: str | None = None
    quality_fields: str | None = None  # ",tss,": what the flag applies to; null on a flagged row = every field
    op_status: int | None = None

class DataPage(Page):
    # counts per kind of row, and {rows, zeros} of every field that carries readings
    summary: dict[str, dict] | None = None
