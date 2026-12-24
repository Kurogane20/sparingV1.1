import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, EmailStr, StringConstraints, field_validator

Role = Literal["admin", "operator", "viewer"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


def _strong(value: str) -> str:
    if len(value) < 8:
        raise ValueError('Password minimal 8 karakter')
    if not re.search(r'[A-Z]', value):
        raise ValueError('Password harus mengandung huruf kapital')
    if not re.search(r'[0-9]', value):
        raise ValueError('Password harus mengandung angka')
    return value


# The same rule wherever a password is set: a new account, a reset by an admin, a change by its owner.
NewPassword = Annotated[str, StringConstraints(max_length=128), AfterValidator(_strong)]


class LoginIn(BaseModel):
    email: EmailStr
    password: str

class RefreshIn(BaseModel):
    refresh_token: str

class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"

class ProfileUpdate(BaseModel):
    name: Name

class PasswordChange(BaseModel):
    current_password: str
    new_password: NewPassword

class UserOut(BaseModel):
    id: int
    name: str
    email: EmailStr
    role: str
    site_uids: list[str] = []
    alarm_email: bool = False      # whether this server can send alarms by email at all

class UserCreate(BaseModel):
    name: Name
    email: EmailStr
    password: NewPassword
    role: Role
    site_uids: list[str] = []

class UserUpdate(BaseModel):
    """What is left out stays as it is."""
    name: Name | None = None
    email: EmailStr | None = None
    password: NewPassword | None = None
    role: Role | None = None
    is_active: bool | None = None
    site_uids: list[str] | None = None

    @field_validator("*")
    @classmethod
    def _stays_filled(cls, value):
        if value is None:
            raise ValueError("must not be null")
        return value
