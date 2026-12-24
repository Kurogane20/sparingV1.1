from pydantic import BaseModel
from datetime import datetime


class SensorHealthOut(BaseModel):
    field: str
    status: str
    anomaly_type: str | None = None
    reason: str | None = None
    last_value: float | None = None
    updated_at: datetime | None = None


class SensorConditionOut(BaseModel):
    field: str
    state: str                     # problem | unknown | idle | ok | not_installed
    text: str
    hint: str | None = None
    value: float | None = None     # the newest measured value and when it was read
    ts: datetime | None = None


class SensorConditionsOut(BaseModel):
    note: str | None = None        # why nothing recent is known, once for all sensors
    sensors: list[SensorConditionOut]
