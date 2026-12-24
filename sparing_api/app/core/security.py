from datetime import datetime, timedelta, timezone
from typing import Optional
import hashlib
import hmac
import jwt
from passlib.hash import argon2
from fastapi import HTTPException, status
import uuid

from app.core.config import settings

def hash_password(p: str) -> str:
    return argon2.hash(p)

def verify_password(p: str, h: str) -> bool:
    return argon2.verify(p, h)

def password_mark(password_hash: str) -> str:
    """Stands for the password in the tokens issued with it (nothing can be derived from it)."""
    return hmac.new(settings.jwt_secret.encode(), password_hash.encode(), hashlib.sha256).hexdigest()[:16]

def is_current(payload: dict, password_hash: str) -> bool:
    """False for a token issued before the password was changed: that ends every
    session opened with the old one. A token without a mark is older than the marks
    themselves; such tokens expire within a week of that release."""
    return payload.get("pw") in (None, password_mark(password_hash))

def create_jwt(sub: str, role: str, user_id: int, expires_minutes: int=60, token_type: str="access", not_after: Optional[datetime]=None, mark: Optional[str]=None):
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=expires_minutes)
    if not_after is not None:
        exp = min(exp, not_after)
    jti = str(uuid.uuid4())
    payload = {
        "sub": sub,
        "role": role,
        "user_id": user_id,
        "pw": mark,
        "jti": jti,
        "type": token_type,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_alg)
    return token, jti, exp

def decode_jwt(token: str):
    try:
        return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_alg])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
