from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints, field_validator

SensorField = Literal["ph", "tss", "cod", "nh3n", "debit"]
MaintenanceType = Literal["calibration", "cleaning", "inspection", "repair", "note"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
# Left empty in a form means not known.
Detail = Annotated[Annotated[str, StringConstraints(max_length=128)] | None,
                   BeforeValidator(lambda value: (value.strip() or None) if isinstance(value, str) else value)]
ModbusAddress = Annotated[int, Field(ge=1, le=247)]

class DeviceCreate(BaseModel):
    site_uid: str
    name: Name
    field: SensorField | None = None      # what it measures; None: a logger or other equipment
    modbus_addr: ModbusAddress | None = None
    model: Detail = None
    serial_no: Detail = None
    is_active: bool = True

class DeviceUpdate(BaseModel):
    name: Name | None = None
    modbus_addr: ModbusAddress | None = None
    model: Detail = None
    serial_no: Detail = None
    is_active: bool | None = None

    @field_validator("name", "is_active")
    @classmethod
    def _stays_filled(cls, value):
        if value is None:   # leaving it out keeps it
            raise ValueError("must not be null")
        return value

class DeviceDue(BaseModel):
    type: str
    at: datetime

class DeviceOut(BaseModel):
    id: int
    site_id: int
    site_uid: str
    name: str
    field: str | None = None
    modbus_addr: int | None = None
    model: str | None = None
    serial_no: str | None = None
    is_active: bool
    sends_data: bool = False                # the logger: readings arrive under its id
    records: int = 0                        # how many maintenance records it has
    last_done: dict[str, datetime] = {}     # the newest record per type
    due: list[DeviceDue] = []               # what comes next, the nearest first

class MaintenanceLogCreate(BaseModel):
    type: MaintenanceType
    notes: str | None = None
    performed_at: datetime
    next_due_at: datetime | None = None
    field: SensorField | None = None        # taken from the device when it is a sensor
    before_value: float | None = None
    after_value: float | None = None
    offset: float | None = None

class MaintenanceLogOut(BaseModel):
    id: int
    device_id: int
    device_name: str
    type: str
    notes: str | None
    performed_by_user_id: int | None
    performed_by_name: str | None
    performed_at: datetime
    next_due_at: datetime | None
    field: str | None = None
    before_value: float | None = None
    after_value: float | None = None
    offset: float | None = None
    created_at: datetime
