import pytest
from sqlalchemy import select

from app.models.models import User
from app.core.security import create_jwt, decode_jwt, hash_password, password_mark


async def _make_user(db, email="op@example.com", password="Secret123", role="operator"):
    db.add(User(name="Op", email=email, password_hash=hash_password(password),
                role=role, is_active=True))
    await db.commit()


@pytest.mark.anyio
async def test_login_success_returns_tokens(client, db_session):
    await _make_user(db_session)
    res = await client.post("/auth/login",
                            json={"email": "op@example.com", "password": "Secret123"})
    assert res.status_code == 200
    body = res.json()
    assert body["access_token"] and body["refresh_token"]
    assert body["token_type"] == "bearer"


@pytest.mark.anyio
async def test_login_wrong_password_401(client, db_session):
    await _make_user(db_session)
    res = await client.post("/auth/login",
                            json={"email": "op@example.com", "password": "nope"})
    assert res.status_code == 401


@pytest.mark.anyio
async def test_login_unknown_email_401(client):
    res = await client.post("/auth/login",
                            json={"email": "ghost@example.com", "password": "whatever"})
    assert res.status_code == 401


@pytest.mark.anyio
async def test_me_requires_auth(client):
    res = await client.get("/auth/me")
    assert res.status_code == 401


@pytest.mark.anyio
async def test_me_returns_user_with_token(client, db_session):
    await _make_user(db_session, email="admin@example.com", role="admin")
    login = await client.post("/auth/login",
                              json={"email": "admin@example.com", "password": "Secret123"})
    token = login.json()["access_token"]
    res = await client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    body = res.json()
    assert body["email"] == "admin@example.com"
    assert body["role"] == "admin"


async def _login_tokens(client, db_session, email):
    await _make_user(db_session, email=email)
    res = await client.post("/auth/login", json={"email": email, "password": "Secret123"})
    return res.json()


@pytest.mark.anyio
async def test_refresh_accepts_token_in_json_body(client, db_session):
    tokens = await _login_tokens(client, db_session, "body-refresh@example.com")

    res = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})

    assert res.status_code == 200
    assert res.json()["access_token"]


@pytest.mark.anyio
async def test_refresh_query_token_still_supported(client, db_session):
    tokens = await _login_tokens(client, db_session, "query-refresh@example.com")

    res = await client.post("/auth/refresh", params={"token": tokens["refresh_token"]})

    assert res.status_code == 200


@pytest.mark.anyio
async def test_refresh_reused_token_is_401(client, db_session):
    tokens = await _login_tokens(client, db_session, "reuse-refresh@example.com")
    first = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert first.status_code == 200

    second = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})

    assert second.status_code == 401


@pytest.mark.anyio
async def test_refresh_keeps_the_session_expiry_from_login(client, db_session):
    # The open dashboard refreshes every hour; if each rotation granted a fresh
    # 7 days the session would never end. A 10-minute token stands in for a
    # session close to its end.
    await _make_user(db_session, email="expiry@example.com")
    user = (await db_session.execute(
        select(User).where(User.email == "expiry@example.com")
    )).scalar_one()
    refresh_token, _, session_end = create_jwt(
        user.email, user.role, user.id, mark=password_mark(user.password_hash), expires_minutes=10, token_type="refresh"
    )

    res = await client.post("/auth/refresh", json={"refresh_token": refresh_token})

    assert res.status_code == 200
    body = res.json()
    session_end_ts = int(session_end.timestamp())
    assert decode_jwt(body["refresh_token"])["exp"] == session_end_ts
    assert decode_jwt(body["access_token"])["exp"] <= session_end_ts


@pytest.mark.anyio
async def test_refresh_concurrent_rotation_is_401_not_500(client, db_session, monkeypatch):
    from sqlalchemy.exc import IntegrityError
    tokens = await _login_tokens(client, db_session, "race-refresh@example.com")

    async def duplicate_jti_commit():
        raise IntegrityError("INSERT INTO auth_token_blacklist", {}, Exception("Duplicate entry"))

    monkeypatch.setattr(db_session, "commit", duplicate_jti_commit)

    res = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})

    assert res.status_code == 401


@pytest.mark.anyio
async def test_the_web_app_can_read_that_it_tried_too_often(client):
    # Without the CORS header the browser hides the answer, and the login page
    # could only guess at a broken connection.
    from app.core.config import settings
    origin = {"Origin": settings.cors_origins[0]}
    for _ in range(settings.login_rate_limit_per_min):
        await client.options("/auth/login", headers={**origin, "Access-Control-Request-Method": "POST"})
        wrong = await client.post("/auth/login", json={"email": "x@example.com", "password": "x"}, headers=origin)
        assert wrong.status_code == 401   # the preflights above are no attempts
    refused = await client.post("/auth/login", json={"email": "x@example.com", "password": "x"}, headers=origin)
    assert refused.status_code == 429
    assert refused.headers.get("access-control-allow-origin") == origin["Origin"]
