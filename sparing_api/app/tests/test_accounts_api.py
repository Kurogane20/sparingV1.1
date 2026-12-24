"""Pengguna and Pengaturan: accounts made and changed by an admin, and what the owner can change."""
import jwt
import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.models.models import Site, User, ViewerSite

PASSWORD_HASH = hash_password("Secret123")


async def _account(db, name, role="viewer", *sites, **values):
    user = User(name=name, email=f"{name}@example.com", password_hash=PASSWORD_HASH, role=role, **values)
    db.add(user)
    await db.flush()
    db.add_all([ViewerSite(user_id=user.id, site_id=site.id) for site in sites])
    await db.commit()
    return user.id


async def _login(client, name, password="Secret123"):
    return await client.post("/auth/login", json={"email": f"{name}@example.com", "password": password})


def _bearer(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


@pytest.fixture
async def admin(client, db_session):
    """Sites A and B, an admin, and the admin's headers."""
    db_session.add_all([Site(uid=uid, name=f"IPAL {uid}", company_name="C", is_active=True) for uid in "AB"])
    user_id = await _account(db_session, "admin", "admin")
    return user_id, _bearer((await _login(client, "admin")).json())


async def _listed(client, headers):
    return {row["id"]: row for row in (await client.get("/admin/users", headers=headers)).json()["users"]}


NEW = {"name": " Budi ", "email": "budi@example.com", "password": "Rahasia1", "role": "operator", "site_uids": ["B", "A"]}


@pytest.mark.anyio
async def test_a_new_account_has_its_sites_from_the_start(client, admin):
    _, headers = admin
    res = await client.post("/admin/users", json=NEW, headers=headers)
    assert res.status_code == 200, res.text
    row = (await _listed(client, headers))[res.json()["id"]]
    assert {key: row[key] for key in ("name", "email", "role", "is_active", "site_uids")} == {
        "name": "Budi", "email": "budi@example.com", "role": "operator", "is_active": True, "site_uids": ["A", "B"]}
    me = await client.get("/auth/me", headers=_bearer((await _login(client, "budi", "Rahasia1")).json()))
    assert me.json()["site_uids"] == ["A", "B"]


@pytest.mark.anyio
@pytest.mark.parametrize("change,code", [
    ({"password": "pendek1"}, 422), ({"password": "tanpakapital1"}, 422), ({"password": "TanpaAngka"}, 422), ({"password": "A1" * 65}, 422),
    ({"name": "  "}, 422), ({"email": "bukan email"}, 422), ({"role": "owner"}, 422),
    ({"email": "admin@example.com"}, 409), ({"site_uids": ["A", "X"]}, 400),
])
async def test_a_wrong_account_is_refused_whole(client, db_session, admin, change, code):
    _, headers = admin
    assert (await client.post("/admin/users", json={**NEW, **change}, headers=headers)).status_code == code
    assert len(await _listed(client, headers)) == 1


@pytest.mark.anyio
async def test_changing_an_account_keeps_what_is_left_out(client, db_session, admin):
    _, headers = admin
    site = await db_session.scalar(select(Site).where(Site.uid == "A"))
    user_id = await _account(db_session, "sari", "viewer", site)

    async def change(values):
        return (await client.patch(f"/admin/users/{user_id}", json=values, headers=headers)).status_code

    async def row():
        found = (await _listed(client, headers))[user_id]
        return found["name"], found["role"], found["site_uids"]

    assert await change({"name": "Sari"}) == 200 and await row() == ("Sari", "viewer", ["A"])
    assert await change({"role": "operator", "site_uids": ["B"]}) == 200 and await row() == ("Sari", "operator", ["B"])
    assert await change({"site_uids": ["X"]}) == 400 and await row() == ("Sari", "operator", ["B"])
    assert await change({"email": "admin@example.com"}) == 409 and await change({"name": None}) == 422
    # An admin sees every site; what was assigned before does not come back later.
    assert await change({"role": "admin"}) == 200 and await row() == ("Sari", "admin", [])
    assert await change({"role": "viewer"}) == 200 and await row() == ("Sari", "viewer", [])
    assert (await client.patch("/admin/users/999", json={"name": "X"}, headers=headers)).status_code == 404


@pytest.mark.anyio
async def test_an_inactive_account_is_out_at_once(client, db_session, admin):
    _, headers = admin
    user_id = await _account(db_session, "sari")
    tokens = (await _login(client, "sari")).json()
    assert (await client.patch(f"/admin/users/{user_id}", json={"is_active": False}, headers=headers)).status_code == 200
    assert (await _listed(client, headers))[user_id]["is_active"] is False
    assert (await client.get("/auth/me", headers=_bearer(tokens))).status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 401
    res = await _login(client, "sari")
    assert (res.status_code, res.json()["detail"]) == (403, "Account is not active")
    assert (await _login(client, "sari", "Salah1234")).status_code == 401     # not told to a stranger
    await client.patch(f"/admin/users/{user_id}", json={"is_active": True}, headers=headers)
    assert (await _login(client, "sari")).status_code == 200


@pytest.mark.anyio
async def test_an_admin_cannot_lock_the_last_door(client, db_session, admin):
    """Another admin has to do it, so at least one always stays."""
    admin_id, headers = admin
    for values in ({"role": "viewer"}, {"is_active": False}, {"password": "Rahasia1"}):
        assert (await client.patch(f"/admin/users/{admin_id}", json=values, headers=headers)).status_code == 400
    assert (await client.delete(f"/admin/users/{admin_id}", headers=headers)).status_code == 400
    assert (await client.patch(f"/admin/users/{admin_id}", json={"name": "Kepala"}, headers=headers)).status_code == 200
    other = await _account(db_session, "admin2", "admin")
    assert (await client.delete(f"/admin/users/{other}", headers=headers)).status_code == 200


@pytest.mark.anyio
async def test_a_reset_password_ends_the_open_sessions(client, db_session, admin):
    _, headers = admin
    user_id = await _account(db_session, "sari")
    tokens = (await _login(client, "sari")).json()
    assert (await client.patch(f"/admin/users/{user_id}", json={"password": "lemah"}, headers=headers)).status_code == 422
    assert (await client.patch(f"/admin/users/{user_id}", json={"password": "Baru12345"}, headers=headers)).status_code == 200
    assert (await client.get("/auth/me", headers=_bearer(tokens))).status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 401
    assert [(await _login(client, "sari", word)).status_code for word in ("Secret123", "Baru12345")] == [401, 200]


@pytest.mark.anyio
async def test_changing_the_own_password_keeps_only_this_session(client, db_session):
    await _account(db_session, "sari")
    here, elsewhere = [(await _login(client, "sari")).json() for _ in range(2)]

    async def change(current, new):
        return await client.post("/auth/change-password", json={"current_password": current, "new_password": new}, headers=_bearer(here))

    assert (await change("Salah1234", "Baru12345")).status_code == 400
    assert (await change("Secret123", "lemah")).status_code == 422
    fresh = (await change("Secret123", "Baru12345")).json()
    assert (await client.get("/auth/me", headers=_bearer(fresh))).status_code == 200
    assert (await client.post("/auth/refresh", json={"refresh_token": fresh["refresh_token"]})).status_code == 200
    for old in (here, elsewhere):
        assert (await client.get("/auth/me", headers=_bearer(old))).status_code == 401
        assert (await client.post("/auth/refresh", json={"refresh_token": old["refresh_token"]})).status_code == 401


@pytest.mark.anyio
@pytest.mark.parametrize("mark", [{}, {"pw": None}, {"pw": ""}])
async def test_a_token_without_a_password_mark_is_refused(client, db_session, mark):
    """Tokens from before the marks: a password change could not end them, so everyone signs in again once."""
    await _account(db_session, "sari")
    tokens = (await _login(client, "sari")).json()

    def older(kind):
        payload = jwt.decode(tokens[kind], settings.jwt_secret, algorithms=[settings.jwt_alg])
        del payload["pw"]
        return jwt.encode({**payload, **mark, "site_uids": []}, settings.jwt_secret, algorithm=settings.jwt_alg)

    assert (await client.get("/auth/me", headers=_bearer({"access_token": older("access_token")}))).status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": older("refresh_token")})).status_code == 401
    assert (await client.get("/auth/me", headers=_bearer(tokens))).status_code == 200     # the mark is the only difference


@pytest.mark.anyio
async def test_the_owner_sees_and_changes_the_own_name(client, db_session, monkeypatch):
    await _account(db_session, "sari")
    headers = _bearer((await _login(client, "sari")).json())
    assert (await client.patch("/auth/profile", json={"name": "  "}, headers=headers)).status_code == 422
    assert (await client.patch("/auth/profile", json={"name": " Sari Dewi ", "role": "admin"}, headers=headers)).json()["name"] == "Sari Dewi"
    me = (await client.get("/auth/me", headers=headers)).json()
    assert (me["name"], me["role"], me["alarm_email"]) == ("Sari Dewi", "viewer", False)
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    assert (await client.get("/auth/me", headers=headers)).json()["alarm_email"] is True


@pytest.mark.anyio
async def test_accounts_are_for_admins_only(client, db_session, admin):
    user_id = await _account(db_session, "op", "operator")
    headers = _bearer((await _login(client, "op")).json())
    for method, path in (("GET", "/admin/users"), ("POST", "/admin/users"), ("PATCH", f"/admin/users/{user_id}"), ("DELETE", f"/admin/users/{user_id}")):
        assert (await client.request(method, path, json=NEW if method == "POST" else {"role": "admin"}, headers=headers)).status_code == 403
