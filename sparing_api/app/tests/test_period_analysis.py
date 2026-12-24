"""GET /analytics/period: figures over every reading of a period."""
from datetime import datetime, timedelta, timezone

import pytest

from app.core.security import hash_password
from app.models.models import AlertRule, SensorData, Site, User

START = datetime(2026, 12, 1, 16, tzinfo=timezone.utc)   # 2 Dec 00:00 in Makassar


async def _site(db, *rows, created_at=START - timedelta(days=30), rule=(None, 200)):
    site = Site(uid="S", name="IPAL", company_name="C", timezone="Asia/Makassar", is_active=True, created_at=created_at)
    db.add_all([site, User(name="a", email="a@example.com", password_hash=hash_password("Secret123"), role="admin", is_active=True)])
    await db.flush()
    db.add(AlertRule(site_id=site.id, field="tss", danger_min=rule[0], danger_max=rule[1], is_active=True))
    db.add_all([SensorData(site_id=site.id, ts=START + timedelta(minutes=at), **values) for at, values in rows])
    await db.commit()


async def _get(client, since=START, until=START + timedelta(days=1), uid="S"):
    token = (await client.post("/auth/login", json={"email": "a@example.com", "password": "Secret123"})).json()["access_token"]
    return await client.get("/analytics/period", headers={"Authorization": f"Bearer {token}"}, params={
        "site_uid": uid, "date_from": since.isoformat(), "date_to": until.isoformat()})


@pytest.mark.anyio
async def test_figures_cover_every_trusted_reading(client, db_session):
    await _site(
        db_session,
        (0, {"tss": 100, "ph": 7}), (2, {"tss": 200, "ph": 7}), (4, {"tss": 210, "ph": 7}), (70, {"tss": 90, "ph": 7}),
        # Doubtful TSS: left out and counted apart; the row's pH still counts.
        (72, {"tss": 999, "ph": 7, "quality_flag": "anomaly", "quality_fields": ",tss,"}),
        # Calibration is no reading.
        (74, {"tss": 500, "ph": 4, "op_status": -2}),
        # Outside the period.
        (-1, {"tss": 1}), (24 * 60, {"tss": 1}),
    )
    data = (await _get(client)).json()
    tss = data["fields"]["tss"]
    assert data["received"] == 5
    assert {k: tss[k] for k in ("count", "doubtful", "breach", "avg", "limit_min", "limit_max")} == {
        "count": 4, "doubtful": 1, "breach": 1, "avg": 150, "limit_min": None, "limit_max": 200}
    assert (tss["min"]["value"], tss["max"]["value"]) == (90, 210)
    assert tss["max"]["ts"].startswith("2026-12-01T16:04")
    assert (data["fields"]["ph"]["count"], data["fields"]["ph"]["breach"]) == (5, 0)
    assert data["fields"]["ph"]["limit_max"] is None
    # Per hour: [average, lowest, highest, readings, outside the limits].
    assert [(row["ts"], row["received"], row["tss"]) for row in data["hours"]] == [
        ("2026-12-01T16:00:00", 3, [170, 100, 210, 3, 1]), ("2026-12-01T17:00:00", 2, [90, 90, 90, 1, 0])]


@pytest.mark.anyio
async def test_the_spread_is_read_from_the_values_themselves(client, db_session):
    await _site(db_session, *((i * 2, {"tss": value}) for i, value in enumerate(reversed(range(1, 101)))))
    tss = (await _get(client)).json()["fields"]["tss"]
    assert (tss["min"]["value"], tss["p5"], tss["median"], tss["p95"], tss["max"]["value"]) == (1, 5, 50, 95, 100)


@pytest.mark.anyio
async def test_a_low_limit_counts_too(client, db_session):
    await _site(db_session, (0, {"tss": 5}), (2, {"tss": 6}), (4, {"tss": 9}), (6, {"tss": 9.1}), rule=(6, 9))
    assert (await _get(client)).json()["fields"]["tss"]["breach"] == 2


@pytest.mark.anyio
async def test_compared_with_the_same_stretch_before(client, db_session):
    day = 24 * 60
    await _site(db_session, (0, {"tss": 120}), (-day, {"tss": 80}), (-1, {"tss": 220}), (-day - 1, {"tss": 1000}))
    assert (await _get(client)).json()["fields"]["tss"]["before"] == {"avg": 150, "count": 2, "breach": 1}


@pytest.mark.anyio
async def test_volume_counts_flow_between_close_readings_only(client, db_session):
    # 60 m³/min for 20 minutes, a silence of 40, then 10 minutes from 0 to 60.
    await _site(db_session, (0, {"debit": 60}), (10, {"debit": 60}), (20, {"debit": 60}), (60, {"debit": 0}), (70, {"debit": 60}))
    data = (await _get(client)).json()
    assert data["fields"]["debit"]["volume_m3"] == 1500
    assert [row["volume"] for row in data["hours"]] == [1200, 300]


@pytest.mark.anyio
async def test_expected_readings_start_with_the_site(client, db_session):
    await _site(db_session, (0, {"tss": 1}), created_at=START + timedelta(hours=20))
    data = (await _get(client)).json()
    assert (data["expected"], data["expected_per_hour"]) == (4 * 30, 30)
    assert datetime.fromisoformat(data["due_from"]) == START + timedelta(hours=20)


@pytest.mark.anyio
async def test_a_period_still_running_ends_now(client, db_session):
    now = datetime.now(timezone.utc)
    await _site(db_session, created_at=now - timedelta(days=9))
    data = (await _get(client, now - timedelta(hours=2), now + timedelta(hours=10))).json()
    assert data["expected"] == 60
    assert datetime.fromisoformat(data["date_to"]) - now < timedelta(minutes=1)
    assert (data["received"], data["fields"], data["hours"]) == (0, {}, [])


@pytest.mark.anyio
async def test_only_a_sensible_period(client, db_session):
    await _site(db_session)
    assert (await _get(client, START, START)).status_code == 400
    assert (await _get(client, START, START + timedelta(days=93))).status_code == 400
    assert (await _get(client, START - timedelta(days=60), START + timedelta(days=32))).status_code == 200
    assert (await _get(client, uid="X")).status_code == 404
