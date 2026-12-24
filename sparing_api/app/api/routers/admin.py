from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import delete, select
from app.core.db import get_db
from app.core.security import hash_password
from app.api.deps import get_current_user, require_roles
from app.models.models import User, Site, ViewerSite
from app.schemas.auth import UserCreate, UserUpdate

router = APIRouter()

# An admin may not do these to the own account: another admin has to, so one always stays.
# The own password is changed with the old one (POST /auth/change-password).
NOT_ON_SELF = {"role", "is_active", "password"}


async def _get_user(user_id: int, db: AsyncSession) -> User:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(404, "User not found")
    return user


async def _site_ids(role: str, site_uids: list[str], db: AsyncSession) -> list[int]:
    """An admin sees every site already; an assignment would only suggest otherwise."""
    wanted = set() if role == "admin" else set(site_uids)
    ids = list((await db.execute(select(Site.id).where(Site.uid.in_(wanted)))).scalars().all())
    if len(ids) != len(wanted):
        raise HTTPException(400, "Unknown site")
    return ids


async def _set_sites(user: User, site_ids: list[int], db: AsyncSession) -> None:
    await db.execute(delete(ViewerSite).where(ViewerSite.user_id == user.id))
    db.add_all([ViewerSite(user_id=user.id, site_id=site_id) for site_id in site_ids])


async def _flush(db: AsyncSession) -> None:
    try:
        await db.flush()
    except IntegrityError:   # the only unique column of an account
        await db.rollback()
        raise HTTPException(409, "Email already in use")


# The web app reads GET /auth/me instead. Kept for a login page that was open before that release.
@router.get("/viewer-sites", dependencies=[Depends(require_roles("viewer", "operator", "admin"))])
async def list_viewer_sites(current_user = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stmt = select(ViewerSite.user_id, ViewerSite.site_id, Site.uid).join(Site, ViewerSite.site_id == Site.id)
    if current_user.role != "admin":
        stmt = stmt.where(ViewerSite.user_id == current_user.id)
    rows = (await db.execute(stmt)).all()
    return {"viewer_sites": [{"user_id": r.user_id, "site_id": r.site_id, "site_uid": r.uid} for r in rows]}


@router.get("/users", dependencies=[Depends(require_roles("admin"))])
async def list_users(db: AsyncSession = Depends(get_db)):
    """Every account with the sites assigned to it (none for an admin, who sees them all)."""
    sites: dict[int, list[str]] = {}
    for user_id, uid in (await db.execute(
            select(ViewerSite.user_id, Site.uid).join(Site, ViewerSite.site_id == Site.id).order_by(Site.uid))).all():
        sites.setdefault(user_id, []).append(uid)
    users = (await db.execute(select(User).order_by(User.id))).scalars().all()
    return {"users": [{
        "id": u.id, "name": u.name, "email": u.email, "role": u.role, "is_active": u.is_active,
        "created_at": u.created_at, "site_uids": [] if u.role == "admin" else sites.get(u.id, []),
    } for u in users]}


@router.post("/users", dependencies=[Depends(require_roles("admin"))])
async def create_user(data: UserCreate, db: AsyncSession = Depends(get_db)):
    site_ids = await _site_ids(data.role, data.site_uids, db)
    user = User(name=data.name, email=data.email, role=data.role, password_hash=hash_password(data.password))
    db.add(user)
    await _flush(db)
    await _set_sites(user, site_ids, db)
    await db.commit()
    return {"ok": True, "id": user.id}


@router.patch("/users/{user_id}")
async def update_user(user_id: int, data: UserUpdate, db: AsyncSession = Depends(get_db),
                      me: User = Depends(require_roles("admin"))):
    user = await _get_user(user_id, db)
    changes = data.model_dump(exclude_unset=True)
    if user.id == me.id and NOT_ON_SELF & changes.keys():
        raise HTTPException(400, "Not on your own account")
    role, site_uids = changes.get("role", user.role), changes.pop("site_uids", None)
    site_ids = None if site_uids is None and role != "admin" else await _site_ids(role, site_uids or [], db)
    if "password" in changes:
        user.password_hash = hash_password(changes.pop("password"))
    for key, value in changes.items():
        setattr(user, key, value)
    await _flush(db)
    if site_ids is not None:
        await _set_sites(user, site_ids, db)
    await db.commit()
    return {"ok": True}


@router.delete("/users/{user_id}")
async def delete_user(user_id: int, db: AsyncSession = Depends(get_db), me: User = Depends(require_roles("admin"))):
    """What the account handled stays, without its name. One that is only not used any more can be made inactive."""
    user = await _get_user(user_id, db)
    if user.id == me.id:
        raise HTTPException(400, "Not on your own account")
    await db.delete(user)
    await db.commit()
    return {"ok": True}
