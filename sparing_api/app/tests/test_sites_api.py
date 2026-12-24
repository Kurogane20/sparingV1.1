"""Adding, changing and deleting a site, and the limits set for it."""
from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from app.models.models import AlertRule, ApiKey, SensorData, SensorDevice, Site, SiteMonitoringConfig, ViewerSite
from app.tests.test_site_access import _login

NEW = {"uid": "NEW-LOG", "name": " IPAL Baru ", "company_name": "PT A", "lat": -0.5, "lon": 110.2, "timezone": "Asia/Makassar"}


@pytest.fixture
async def admin(client, db_session):
    return (await _login(client, db_session, "admin"))[1]


async def _site(db, uid="A-LOG", **values):
    site = Site(uid=uid, name="IPAL A", company_name="PT A", is_active=True, **values)
    db.add(site)
    await db.commit()
    return site


@pytest.mark.anyio
async def test_a_new_site_starts_with_the_default_limits(client, db_session, admin):
    assert (await client.post("/sites", json=NEW, headers=admin)).status_code == 200
    site = (await client.get("/sites/NEW-LOG", headers=admin)).json()
    assert (site["name"], site["timezone"], site["last_ingest_at"]) == ("IPAL Baru", "Asia/Makassar", None)
    rules = (await client.get("/alert-rules?site_uid=NEW-LOG", headers=admin)).json()
    assert len(rules) == 8 and all(rule["is_default"] for rule in rules)
    assert (await client.post("/sites", json=NEW, headers=admin)).status_code == 409


@pytest.mark.anyio
@pytest.mark.parametrize("change", [
    {"uid": "A LOG"}, {"uid": ""}, {"name": "  "}, {"company_name": ""}, {"lat": 91}, {"lon": -181}, {"timezone": "Asia/Tokyo"},
])
async def test_a_wrong_site_is_refused(client, db_session, admin, change):
    assert (await client.post("/sites", json={**NEW, **change}, headers=admin)).status_code == 422
    assert await db_session.scalar(select(func.count(Site.id))) == 0


@pytest.mark.anyio
async def test_a_coordinate_can_be_cleared_but_a_name_cannot(client, db_session, admin):
    sent = datetime(2026, 12, 24, 5, tzinfo=timezone.utc)
    await _site(db_session, lat=0.0, lon=0.0, last_ingest_at=sent)
    assert (await client.patch("/sites/A-LOG", json={"lat": None, "lon": None}, headers=admin)).status_code == 200
    site = (await client.get("/sites", headers=admin)).json()[0]
    assert (site["lat"], site["lon"], site["name"], site["last_ingest_at"][:16]) == (None, None, "IPAL A", "2026-12-24T05:00")
    for change in ({"name": None}, {"name": " "}, {"is_active": None}, {"timezone": None}):
        assert (await client.patch("/sites/A-LOG", json=change, headers=admin)).status_code == 422, change


@pytest.mark.anyio
async def test_only_a_site_without_readings_and_devices_can_be_deleted(client, db_session, admin):
    site = await _site(db_session)
    device = SensorDevice(site_id=site.id, name="DEVICE-001")
    db_session.add(device)
    await db_session.commit()
    reading = SensorData(site_id=site.id, ts=datetime(2026, 12, 1, tzinfo=timezone.utc), ph=7)
    db_session.add(reading)
    await db_session.commit()
    for row, reason in ((reading, "Site has readings"), (device, "Site has devices")):
        answer = await client.delete("/sites/A-LOG", headers=admin)
        assert (answer.status_code, answer.json()["detail"]) == (409, reason)
        await db_session.delete(row)
        await db_session.commit()

    # What an operator's new site already carries does not hold it back.
    user_id, operator = await _login(client, db_session, "operator")
    assert (await client.post("/sites", json=NEW, headers=operator)).status_code == 200
    new = await db_session.scalar(select(Site.id).where(Site.uid == "NEW-LOG"))
    db_session.add(ApiKey(site_id=new, name="k", token_hash="h"))
    await db_session.commit()
    assert (await client.delete("/sites/NEW-LOG", headers=operator)).status_code == 403
    for uid in ("A-LOG", "NEW-LOG"):
        assert (await client.delete(f"/sites/{uid}", headers=admin)).status_code == 200
    for model in (Site, ViewerSite, ApiKey):
        assert await db_session.scalar(select(func.count(model.id))) == 0, model


@pytest.mark.anyio
async def test_limits_must_make_sense(client, db_session, admin):
    await _site(db_session)
    post = lambda body: client.post("/alert-rules?site_uid=A-LOG", json=body, headers=admin)
    made = await post({"field": "ph", "danger_min": 6, "danger_max": 9, "warning_min": 6.5, "warning_max": 8.5})
    assert made.status_code == 200 and made.json()["is_default"] is True
    assert (await post({"field": "ph", "danger_max": 9})).status_code == 409
    for body in ({"danger_min": 9, "danger_max": 6}, {"danger_max": 9, "warning_max": 9.5}, {"danger_min": 6, "warning_min": 5}):
        assert (await post({"field": "tss", **body})).status_code == 422, body

    patch = lambda body: client.patch(f"/alert-rules/{made.json()['id']}", json=body, headers=admin)
    assert (await patch({"danger_max": 8})).status_code == 422          # below the warning that stays
    assert (await patch({"danger_max": 8.5, "warning_max": 8.5})).status_code == 200   # equal: no early warning
    changed = (await client.get("/alert-rules?site_uid=A-LOG", headers=admin)).json()
    assert [(rule["danger_max"], rule["is_default"]) for rule in changed] == [(8.5, False)]
    cleared = await patch({"danger_min": None, "danger_max": None, "warning_min": None, "warning_max": None})
    assert cleared.status_code == 200 and cleared.json()["danger_max"] is None
