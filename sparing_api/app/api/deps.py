# AFTER
from fastapi import Depends, HTTPException, status, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import ColumnElement, select, true
from dataclasses import dataclass
from typing import Mapping

from app.core.db import get_db
from app.core.security import decode_jwt, is_current
from app.models.models import User, ViewerSite, Site, AuthTokenBlacklist

bearer_scheme = HTTPBearer(auto_error=False)

async def get_current_token(
    creds: HTTPAuthorizationCredentials = Security(bearer_scheme),
) -> str:
    if not creds:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return creds.credentials  # JWT string

async def get_current_user(
    token: str = Depends(get_current_token),   # 👈 pakai bearer, bukan OAuth2
    db: AsyncSession = Depends(get_db),
) -> User:
    payload = decode_jwt(token)
    if payload.get("type") != "access":
        raise HTTPException(status_code=401, detail="Invalid token")
    jti = payload.get("jti")
    # blacklist check
    res = await db.execute(select(AuthTokenBlacklist).where(AuthTokenBlacklist.jti == jti))
    if res.scalar_one_or_none():
        raise HTTPException(status_code=401, detail="Token revoked")

    uid = payload.get("user_id")
    res = await db.execute(select(User).where(User.id == uid, User.is_active == True))
    user = res.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if not is_current(payload, user.password_hash):
        raise HTTPException(status_code=401, detail="Password changed")

    # The account's role, not the token's: a demoted admin loses the rights at once.
    user._role = user.role
    return user

def require_roles(*roles: str):
    async def _dep(user: User = Depends(get_current_user)):
        if user._role not in roles:
            raise HTTPException(status_code=403, detail="Forbidden")
        return user
    _dep.roles = roles
    return _dep


@dataclass(frozen=True)
class SiteScope:
    """The sites an account may see and act on. `sites` maps id to uid; None is
    every site. An empty mapping is no site at all, never "no restriction"."""
    sites: Mapping[int, str] | None

    def allows(self, site_id: int) -> bool:
        return self.sites is None or site_id in self.sites

    def only(self, column) -> ColumnElement[bool]:
        """SQL condition keeping the rows whose site id (`column`) is in scope."""
        return true() if self.sites is None else column.in_(list(self.sites))

    def check(self, site_id: int) -> None:
        if not self.allows(site_id):
            raise HTTPException(status_code=403, detail="Forbidden")


async def get_site_scope(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> SiteScope:
    """Admins see every site, everybody else only the sites assigned to them.

    Read from the database, not from the token, so that giving or taking away a
    site counts at once. Every endpoint that touches a site's data takes this
    (test_site_access.py fails for one that does not)."""
    if user._role == "admin":
        return SiteScope(None)
    rows = await db.execute(
        select(Site.id, Site.uid).join(ViewerSite, ViewerSite.site_id == Site.id).where(ViewerSite.user_id == user.id))
    return SiteScope(dict(rows.tuples().all()))
