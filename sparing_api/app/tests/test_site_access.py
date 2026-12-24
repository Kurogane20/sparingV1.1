"""Who may see which site: admins every site, operators and viewers only the
sites assigned to them, also when nothing is assigned."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.routing import APIRoute
from sqlalchemy import func, select

from app.api.deps import get_site_scope
from app.core.security import hash_password
from app.main import app
from app.models.models import (
    Alert, AlertRule, LoggerEvent, LoggerIncident, LoggerStatus, MaintenanceLog, SensorData, SensorDevice, Site, User, ViewerSite,
)
from app.utils.monitoring_config import ensure_site_monitoring_defaults

NOW = datetime.now(timezone.utc)
PASSWORD_HASH = hash_password("Secret123")


async def _login(client, db, role, *sites, email=None):
    email = email or f"{role}{len(sites)}@example.com"
    user = User(name=role, email=email, password_hash=PASSWORD_HASH, role=role, is_active=True)
    db.add(user)
    await db.flush()
    db.add_all([ViewerSite(user_id=user.id, site_id=site.id) for site in sites])
    await db.commit()
    answer = (await client.post("/auth/login", json={"email": email, "password": "Secret123"})).json()
    return user.id, {"Authorization": f"Bearer {answer['access_token']}"}


@pytest.fixture
async def world(db_session):
    """Two sites, A and B, each with one of everything."""
    found = {}
    for uid in ("A", "B"):
        site = Site(uid=uid, name=f"IPAL {uid}", company_name="C", is_active=True)
        db_session.add(site)
        await db_session.flush()
        device = SensorDevice(site_id=site.id, name="DEVICE-001")
        rule = AlertRule(site_id=site.id, field="tss", warning_max=150, danger_max=200, is_active=True)
        alert = Alert(site_id=site.id, field="tss", value=250, threshold_type="danger", status="active", triggered_at=NOW)
        db_session.add_all([device, rule, alert])
        await db_session.flush()
        log = MaintenanceLog(device_id=device.id, type="calibration", performed_at=NOW, created_at=NOW)
        db_session.add_all([
            log,
            SensorData(site_id=site.id, device_id=device.id, ts=NOW - timedelta(minutes=5), ph=7, tss=250),
            LoggerStatus(site_id=site.id, state="alive", state_since=NOW, last_heartbeat_at=NOW),
            LoggerEvent(site_id=site.id, event_uid=f"ev-{uid}", type="started", ts=NOW, received_at=NOW, severity="info"),
            LoggerIncident(site_id=site.id, kind="down", started_at=NOW - timedelta(hours=1)),
        ])
        await ensure_site_monitoring_defaults(db_session, site.id, None)
        await db_session.flush()
        found[uid] = {"site": site, "device": device.id, "rule": rule.id, "alert": alert.id, "log": log.id}
    await db_session.commit()
    return found


# Lists without a chosen site, and what names the site in each row.
LISTS = {
    "/sites": "uid", "/devices": "site_id", "/data": "site_id", "/alerts": "site_uid", "/alerts?page=1": "site_uid",
    "/logger/status": "site_uid", "/logger/events": "site_uid", "/logger/events?page=1": "site_uid",
    "/logger/diagnosis": "site_uid", "/logger/incidents": "site_uid",
}
# Reads of one site (or one thing of it); {x} is filled in per site.
READS = [
    "/sites/{uid}", "/sites/{uid}/sensor-health", "/sites/{uid}/sensor-condition", "/sites/{uid}/monitoring-config",
    "/sites/{uid}/stats/last-seen", "/sites/{uid}/metrics", "/data/last?site_uid={uid}",
    "/devices/{device}", "/devices/{device}/health", "/devices/{device}/maintenance",
    "/alert-rules?site_uid={uid}", "/alerts/{alert}",
    "/analytics/timeseries?site_uid={uid}&preset=1h", "/analytics/gaps?site_uid={uid}",
    "/analytics/volume?site_uid={uid}", "/analytics/statistics?site_uid={uid}",
    "/analytics/availability?site_uid={uid}", "/analytics/transmission?site_uid={uid}",
    "/analytics/period?site_uid={uid}&date_from=2026-12-01T00:00:00Z&date_to=2026-12-02T00:00:00Z",
    "/reports/generate?site_uid={uid}&period_from=2026-12-01&period_to=2026-12-02",
]


def _path(path, thing):
    return path.format(uid=thing["site"].uid, **{k: v for k, v in thing.items() if k != "site"})


@pytest.mark.anyio
@pytest.mark.parametrize("role", ["operator", "viewer"])
async def test_lists_hold_only_assigned_sites(client, db_session, world, role):
    a, b = world["A"]["site"], world["B"]["site"]
    _, none = await _login(client, db_session, role)
    _, one = await _login(client, db_session, role, a)
    _, admin = await _login(client, db_session, "admin")
    for path, key in LISTS.items():
        for headers, sites in ((admin, (a, b)), (one, (a,)), (none, ())):
            res = await client.get(path, headers=headers)
            assert res.status_code == 200, path
            rows = res.json()["items"] if isinstance(res.json(), dict) else res.json()
            assert {row[key] for row in rows} == {site.id if key == "site_id" else site.uid for site in sites}, path


@pytest.mark.anyio
@pytest.mark.parametrize("role", ["operator", "viewer"])
async def test_one_site_is_refused_unless_assigned(client, db_session, world, role):
    _, none = await _login(client, db_session, role)
    _, one = await _login(client, db_session, role, world["A"]["site"])
    _, admin = await _login(client, db_session, "admin")
    for path in READS:
        # The admin reads it first: an answer kept in the cache must not leak either.
        assert (await client.get(_path(path, world["B"]), headers=admin)).status_code == 200, path
        assert (await client.get(_path(path, world["A"]), headers=one)).status_code == 200, path
        for headers in (one, none):
            assert (await client.get(_path(path, world["B"]), headers=headers)).status_code in (403, 404), path


@pytest.mark.anyio
@pytest.mark.parametrize("role", ["operator", "viewer"])
async def test_counts_and_totals_leave_other_sites_out(client, db_session, world, role):
    _, none = await _login(client, db_session, role)
    _, one = await _login(client, db_session, role, world["A"]["site"])
    for headers, own in ((one, 1), (none, 0)):
        get = lambda path: client.get(path, headers=headers)
        assert (await get("/alerts/count")).json()["count"] == own
        assert (await get("/alerts?page=1")).json()["counts"]["active"] == own
        assert (await get("/stats/completeness")).json()["actual"] == own
        assert (await get("/stats/compliance")).json()["checked"] == own
        # Naming the other site gives nothing of it.
        assert (await get("/alerts/count?site_uid=B")).json()["count"] == 0
        assert (await get("/data?site_uid=B")).json()["items"] == []
        assert (await get("/data?site_uid=B&summary=1")).json()["total"] == 0
        assert (await get("/devices?site_uid=B")).json() == []
        assert (await get("/logger/events?site_uid=B")).json() == []
        assert (await get("/logger/incidents?site_uid=B")).json() == []
        assert (await get("/stats/completeness?site_uid=B")).json()["actual"] == 0
        assert (await get("/alerts?site_uid=B")).status_code == 403


CONFIG = {"cadence_seconds": 120, "stale_after_seconds": 600, "max_chart_points": 1000, "max_range_days": 31, "rules": []}
WRITES = [
    ("PATCH", "/sites/{uid}", {"name": "Diganti"}),
    ("PUT", "/sites/{uid}/monitoring-config", CONFIG),
    ("POST", "/devices", {"site_uid": "{uid}", "name": "D"}),
    ("PATCH", "/devices/{device}", {"name": "Diganti"}),
    ("POST", "/devices/{device}/maintenance", {"type": "calibration", "performed_at": NOW.isoformat()}),
    ("DELETE", "/devices/{device}/maintenance/{log}", None),
    ("POST", "/alert-rules?site_uid={uid}", {"field": "cod", "danger_max": 300}),
    ("PATCH", "/alert-rules/{rule}", {"danger_max": 999}),
    ("PATCH", "/alerts/{alert}/acknowledge", None),
    ("PATCH", "/alerts/{alert}/followup", {"note": "n"}),
    ("PATCH", "/alerts/{alert}/resolve", {"note": "n"}),
    ("POST", "/ingest/state", {"site_uid": "{uid}", "ts": NOW.isoformat(), "ph": 7}),
]


@pytest.mark.anyio
async def test_an_operator_changes_only_assigned_sites(client, db_session, world):
    _, one = await _login(client, db_session, "operator", world["A"]["site"])

    async def send(method, path, body, thing):
        body = {k: thing["site"].uid if v == "{uid}" else v for k, v in body.items()} if body else body
        return await client.request(method, _path(path, thing), json=body, headers=one)

    for method, path, body in WRITES:
        assert (await send(method, path, body, world["B"])).status_code in (403, 404), (method, path)
    bulk = await client.post("/ingest/bulk", json={"bulk": [{"site_uid": "B", "ts": NOW.isoformat(), "ph": 7}]}, headers=one)
    assert bulk.json()["results"] == [{"ok": False, "error": "Forbidden"}]
    # Nothing of B moved.
    await db_session.refresh(world["B"]["site"])
    assert world["B"]["site"].name == "IPAL B"
    alert = await db_session.get(Alert, world["B"]["alert"], populate_existing=True)
    rule = await db_session.get(AlertRule, world["B"]["rule"], populate_existing=True)
    assert (alert.status, alert.followup_note, rule.danger_max) == ("active", None, 200)
    assert await db_session.get(MaintenanceLog, world["B"]["log"]) is not None
    assert await db_session.scalar(select(func.count(SensorData.id)).where(SensorData.site_id == world["B"]["site"].id)) == 1
    for method, path, body in WRITES:
        assert (await send(method, path, body, world["A"])).status_code == 200, (method, path)


@pytest.mark.anyio
async def test_an_assignment_counts_at_once_and_operators_can_have_one(client, db_session, world):
    """The admin assigns and takes away while the operator stays signed in."""
    _, admin = await _login(client, db_session, "admin")
    user_id, headers = await _login(client, db_session, "operator")

    async def sites():
        listed = [row["uid"] for row in (await client.get("/sites", headers=headers)).json()]
        me = (await client.get("/auth/me", headers=headers)).json()["site_uids"]
        assert me == listed
        return listed

    assert await sites() == []
    change = {"user_id": user_id, "site_uid": "B"}
    assert (await client.post("/admin/viewer-sites", json=change, headers=admin)).status_code == 200
    assert await sites() == ["B"]
    assert (await client.request("DELETE", "/admin/viewer-sites", json=change, headers=admin)).status_code == 200
    assert await sites() == []
    # Admins see everything already; an assignment would only suggest otherwise.
    admin_id = await db_session.scalar(select(User.id).where(User.role == "admin"))
    assert (await client.post("/admin/viewer-sites", json={**change, "user_id": admin_id}, headers=admin)).status_code == 400


@pytest.mark.anyio
async def test_a_site_an_operator_adds_is_theirs(client, db_session, world):
    _, headers = await _login(client, db_session, "operator", world["A"]["site"])
    res = await client.post("/sites", json={"uid": "C", "name": "Baru", "company_name": "C"}, headers=headers)
    assert res.status_code == 200
    assert {row["uid"] for row in (await client.get("/sites", headers=headers)).json()} == {"A", "C"}


@pytest.mark.anyio
async def test_an_account_with_sites_can_be_deleted(client, db_session, world):
    _, admin = await _login(client, db_session, "admin")
    user_id, _ = await _login(client, db_session, "operator", world["A"]["site"])
    assert (await client.delete(f"/admin/users/{user_id}", headers=admin)).status_code == 200
    assert await db_session.scalar(select(func.count(ViewerSite.id))) == 0
    assert await db_session.scalar(select(func.count(Site.id))) == 2


# Routes that hold no site's data, or that a logger opens with its own token.
WITHOUT_SCOPE = {
    "GET /", "GET /healthz", "GET /readyz",
    "POST /auth/login", "POST /auth/refresh", "POST /auth/logout", "PATCH /auth/profile", "POST /auth/change-password",
    "GET /api/get-key", "POST /api/post-data", "POST /logger/heartbeat", "POST /logger/events",
    "POST /sites",               # makes a new site
    "GET /admin/viewer-sites",   # lists the account's own assignments
}


def _calls(dependant):
    for child in dependant.dependencies:
        yield child.call
        yield from _calls(child)


def test_every_route_checks_the_account_s_sites():
    """A new endpoint must take `get_site_scope` or be for admins only."""
    open_routes = set()
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        calls = list(_calls(route.dependant))
        admin_only = any(getattr(call, "roles", None) == ("admin",) for call in calls)
        if not admin_only and get_site_scope not in calls:
            open_routes |= {f"{method} {route.path}" for method in route.methods}
    assert open_routes == WITHOUT_SCOPE


@pytest.mark.anyio
async def test_a_reading_names_only_a_device_of_its_own_site(client, db_session, world):
    """A foreign device id would show up in the other site's device health."""
    _, headers = await _login(client, db_session, "operator", world["A"]["site"])
    before = (await db_session.execute(select(func.count(SensorData.id)))).scalar_one()
    for device_id in (world["B"]["device"], 999999):
        res = await client.post("/ingest/state", headers=headers, json={
            "site_uid": "A", "device_id": device_id, "ts": NOW.isoformat(), "ph": 7})
        assert res.status_code == 400
    assert (await db_session.execute(select(func.count(SensorData.id)))).scalar_one() == before
    res = await client.post("/ingest/state", headers=headers, json={
        "site_uid": "A", "device_id": world["A"]["device"], "ts": NOW.isoformat(), "ph": 7})
    assert res.status_code == 200


@pytest.mark.anyio
async def test_device_health_ignores_readings_of_another_site(client, db_session, world):
    db_session.add(SensorData(site_id=world["A"]["site"].id, device_id=world["B"]["device"], ts=NOW, ph=7))
    await db_session.commit()
    _, headers = await _login(client, db_session, "operator", world["B"]["site"])
    health = (await client.get(f"/devices/{world['B']['device']}/health", headers=headers)).json()
    assert health["data_count_24h"] == 1


@pytest.mark.anyio
async def test_a_changed_role_counts_at_once(client, db_session, world):
    """The role comes from the account, not from a token issued before the change."""
    user_id, headers = await _login(client, db_session, "admin")
    assert len((await client.get("/sites", headers=headers)).json()) == 2
    (await db_session.get(User, user_id)).role = "viewer"
    await db_session.commit()
    assert (await client.get("/sites", headers=headers)).json() == []
    assert (await client.get("/admin/users", headers=headers)).status_code == 403
    assert (await client.get("/auth/me", headers=headers)).json()["role"] == "viewer"


@pytest.mark.anyio
async def test_a_refresh_token_opens_nothing_but_a_refresh(client, db_session):
    await _login(client, db_session, "admin", email="r@example.com")
    tokens = (await client.post("/auth/login", json={"email": "r@example.com", "password": "Secret123"})).json()
    res = await client.get("/auth/me", headers={"Authorization": f"Bearer {tokens['refresh_token']}"})
    assert res.status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 200
