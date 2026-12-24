from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from app.core.db import get_db
from app.core.config import settings
from app.core.security import create_jwt, decode_jwt, hash_password, is_current, password_mark, verify_password
from app.models.models import User, AuthTokenBlacklist
from app.schemas.auth import LoginIn, PasswordChange, ProfileUpdate, RefreshIn, TokenOut, UserOut
from app.api.deps import SiteScope, get_current_user, get_current_token, get_site_scope
from datetime import datetime, timezone

router = APIRouter()


def _tokens(user: User, not_after: datetime | None = None) -> dict:
    def token(kind: str, minutes: int) -> str:
        return create_jwt(user.email, user.role, user.id, expires_minutes=minutes, token_type=kind,
                          not_after=not_after, mark=password_mark(user.password_hash))[0]
    return {"access_token": token("access", 60), "refresh_token": token("refresh", 60 * 24 * 7), "token_type": "bearer"}


@router.post("/login", response_model=TokenOut)
async def login(data: LoginIn, db: AsyncSession = Depends(get_db)):
    """Authenticate user and return JWT tokens."""
    res = await db.execute(select(User).where(User.email == data.email))
    user = res.scalar_one_or_none()
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not user.is_active:   # said only to someone who knows the password
        raise HTTPException(status_code=403, detail="Account is not active")
    return _tokens(user)


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user), scope: SiteScope = Depends(get_site_scope)):
    """Get current authenticated user info. `site_uids` is empty for an admin, who sees every site."""
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user._role,
        "site_uids": sorted((scope.sites or {}).values()),
        "alarm_email": bool(settings.smtp_host),
    }


@router.post("/refresh", response_model=TokenOut)
async def refresh(
    body: RefreshIn | None = Body(default=None),
    token: str | None = Query(
        default=None,
        description="Deprecated: tokens in the URL end up in access logs; send refresh_token in the body.",
    ),
    db: AsyncSession = Depends(get_db),
):
    """Refresh access token using refresh token. Old refresh token is rotated (blacklisted)."""
    token = body.refresh_token if body is not None else token
    if not token:
        raise HTTPException(400, "Refresh token wajib diisi")
    payload = decode_jwt(token)
    if payload.get("type") != "refresh":
        raise HTTPException(400, "Not a refresh token")

    jti = payload.get("jti")
    # Blacklist check — reject if this refresh token was already used/revoked
    bl = await db.execute(select(AuthTokenBlacklist).where(AuthTokenBlacklist.jti == jti))
    if bl.scalar_one_or_none():
        raise HTTPException(status_code=401, detail="Token sudah tidak berlaku")

    user_id = payload.get("user_id")
    res = await db.execute(select(User).where(User.id == user_id, User.is_active == True))
    user = res.scalar_one_or_none()
    if not user or not is_current(payload, user.password_hash):
        raise HTTPException(401, "User not found")

    # Blacklist old refresh token (token rotation)
    exp = payload.get("exp")
    if jti and exp:
        db.add(AuthTokenBlacklist(
            jti=jti,
            user_id=user_id,
            expires_at=datetime.fromtimestamp(exp, tz=timezone.utc),
            reason="rotated",
        ))
        try:
            await db.commit()
        except IntegrityError:
            # A concurrent request rotated this same token first (unique jti):
            # it is spent, exactly like the blacklist check above.
            await db.rollback()
            raise HTTPException(status_code=401, detail="Token sudah tidak berlaku")

    # The rotated tokens keep the login's expiry: a session ends 7 days after
    # login however often the open dashboard refreshes it.
    session_end = datetime.fromtimestamp(exp, tz=timezone.utc) if exp else None
    return _tokens(user, not_after=session_end)


@router.patch("/profile")
async def update_profile(
    data: ProfileUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Update own name."""
    user.name = data.name
    await db.commit()
    return {"ok": True, "name": user.name}


@router.post("/change-password", response_model=TokenOut)
async def change_password(
    data: PasswordChange,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Change own password. Every session opened with the old one ends; the answer
    holds new tokens, so that the one making the change goes on."""
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(400, "Password saat ini salah")
    user.password_hash = hash_password(data.new_password)
    await db.commit()
    return _tokens(user)


@router.post("/logout")
async def logout(
    token: str = Depends(get_current_token),
    db: AsyncSession = Depends(get_db),
):
    """Logout user by blacklisting the current access token."""
    try:
        pl = decode_jwt(token)
        jti = pl.get("jti")
        user_id = pl.get("user_id")
        exp = pl.get("exp")

        if jti and user_id and exp:
            db.add(AuthTokenBlacklist(
                jti=jti,
                user_id=user_id,
                expires_at=datetime.fromtimestamp(exp, tz=timezone.utc),
                reason="logout",
            ))
            await db.commit()
    except Exception:
        pass  # Client is already logged out

    return {"ok": True}
