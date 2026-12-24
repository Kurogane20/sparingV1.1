from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator
from datetime import datetime

Timezone = Literal['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura']
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
# The logger sends its uid in a URL and a token: no spaces.
Uid = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r'^[A-Za-z0-9._-]{1,64}$')]
Lat = Annotated[float, Field(ge=-90, le=90)]
Lon = Annotated[float, Field(ge=-180, le=180)]

class SiteCreate(BaseModel):
    uid: Uid
    name: Text
    company_name: Text
    lat: Lat | None = None
    lon: Lon | None = None
    is_active: bool = True
    timezone: Timezone = 'Asia/Jakarta'

class SiteUpdate(BaseModel):
    name: Text | None = None
    company_name: Text | None = None
    lat: Lat | None = None
    lon: Lon | None = None
    is_active: bool | None = None
    timezone: Timezone | None = None

    @field_validator('name', 'company_name', 'is_active', 'timezone')
    @classmethod
    def _stays_filled(cls, value):
        if value is None:   # leaving it out keeps it; only a coordinate can be cleared
            raise ValueError('must not be null')
        return value

class SiteOut(BaseModel):
    id: int
    uid: str
    name: str
    company_name: str
    lat: float | None = None
    lon: float | None = None
    is_active: bool
    timezone: str = 'Asia/Jakarta'
    last_ingest_at: datetime | None = None   # the last send the logger got through

class SiteDeviceKeyOut(BaseModel):
    uid: str
    name: str
    device_secret: str
    last_ingest_at: datetime | None = None

    model_config = {"from_attributes": True}
