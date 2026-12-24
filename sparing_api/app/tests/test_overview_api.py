"""GET /overview: what the Command Center shows of every site."""
from datetime import datetime, timedelta, timezone

import pytest

from app.core.security import hash_password
from app.models.models import AlertRule, LoggerStatus, SensorData, Site, User
from app.utils import logger_incidents
from app.utils.local_day import local_midnight_utc, site_utc_offset


def _now():
    return datetime.now(timezone.utc)


async def _login(client, db, role="admin"):
    db.add(User(name=role, email=f"{role}@example.com", password_hash=hash_password("Secret123"), role=role))
    await db.commit()
    res = await client.post("/auth/login", json={"email": f"{role}@example.com", "password": "Secret123"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _site(db, uid, tz="Asia/Jakarta", heartbeat=None, **status):
    site = Site(uid=uid, name=f"IPAL {uid}", company_name="PT A", timezone=tz, is_active=True, created_at=_now() - timedelta(days=90))
    db.add(site)
    await db.flush()
    if heartbeat is not None:
        db.add(LoggerStatus(site_id=site.id, state="alive", last_heartbeat_at=heartbeat, **status))
    return site


def _readings(db, site, newest, count, **values):
    """`count` readings, two minutes apart; a list gives a field one value per reading, newest first."""
    for i in range(count):
        row = {field: value[i] if isinstance(value, list) else value for field, value in values.items()}
        db.add(SensorData(site_id=site.id, ts=newest - timedelta(minutes=2 * i), created_at=_now(), **row))


def _limit(db, site, field, **limits):
    db.add(AlertRule(site_id=site.id, field=field, is_active=limits.pop("is_active", True), **limits))


async def _overview(client, headers):
    res = await client.get("/overview", headers=headers)
    assert res.status_code == 200, res.text
    return {row["uid"]: row for row in res.json()["sites"]}


def _minutes_of(tz):
    """How long the site's own day has lasted: a day just begun holds too few readings to test."""
    offset = site_utc_offset(tz, _now())
    return (_now() - local_midnight_utc((_now() + offset).date(), offset)).total_seconds() / 60


@pytest.mark.anyio
async def test_a_site_shows_its_readings_with_their_limits(client, db_session):
    if _minutes_of("Asia/Jakarta") < 20:
        pytest.skip("the readings would belong to yesterday")
    headers = await _login(client, db_session)
    site = await _site(db_session, "A", heartbeat=_now(), last_send_ok_mm=True, last_send_ok_klhk=True)
    _readings(db_session, site, _now() - timedelta(minutes=4), 5, ph=[7.0, 7.1, 7.2, 7.1, 7.0], tss=[182.0, 210.0, 190.0, 230.0, 181.0],
              cod=0.0, debit=[1.1, 1.2, 1.1, 1.3, 1.2])
    _limit(db_session, site, "tss", warning_max=150.0, danger_max=200.0)
    _limit(db_session, site, "ph", warning_min=6.5, warning_max=8.5, danger_min=6.0, danger_max=9.0, is_active=False)
    _limit(db_session, site, "pm25", danger_max=65.0)      # not one of the logger's sensors
    await db_session.commit()

    row = (await _overview(client, headers))["A"]
    assert (row["logger"]["state"], row["logger"]["findings"], row["silent"]) == ("normal", [], None)
    sensors = {sensor["field"]: sensor for sensor in row["sensors"]}
    assert (sensors["tss"]["value"], sensors["tss"]["state"], sensors["tss"]["outside_today"]) == (182.0, "ok", 2)
    assert sensors["tss"]["rule"] == {"warning_min": None, "warning_max": 150.0, "danger_min": None, "danger_max": 200.0}
    assert sensors["ph"]["rule"] is None                    # a limit switched off is no limit
    assert (sensors["cod"]["state"], sensors["cod"]["value"]) == ("not_installed", None)   # a constant 0 is no reading
    assert row["today"]["actual"] == 5


@pytest.mark.anyio
async def test_readings_that_are_no_measurement_break_no_limit(client, db_session):
    headers = await _login(client, db_session)
    site = await _site(db_session, "A", heartbeat=_now())
    newest = _now() - timedelta(minutes=2)
    if _minutes_of("Asia/Jakarta") < 20:
        pytest.skip("the readings would belong to yesterday")
    for minutes, values in ((0, {"tss": 40.0}), (2, {"tss": 900.0, "op_status": -2}), (4, {"tss": 900.0, "quality_flag": "sensor_error", "quality_fields": ",tss,"}),
                            (6, {"tss": 900.0, "quality_flag": "sensor_error", "quality_fields": ",ph,"}), (8, {"tss": None})):
        db_session.add(SensorData(site_id=site.id, ts=newest - timedelta(minutes=minutes), created_at=_now(), ph=7.0, **values))
    db_session.add(SensorData(site_id=site.id, ts=newest - timedelta(days=2), created_at=_now(), tss=900.0))   # not today
    _limit(db_session, site, "tss", danger_max=200.0)
    await db_session.commit()

    sensors = {sensor["field"]: sensor for sensor in (await _overview(client, headers))["A"]["sensors"]}
    assert sensors["tss"]["outside_today"] == 1             # only the one whose flag is about another sensor


@pytest.mark.anyio
async def test_a_silent_site_says_why(client, db_session):
    headers = await _login(client, db_session)
    dead = await _site(db_session, "DEAD", heartbeat=_now() - timedelta(days=14))
    _readings(db_session, dead, _now() - timedelta(days=14), 3, ph=7.0)
    stuck = await _site(db_session, "STUCK", heartbeat=_now())
    _readings(db_session, stuck, _now() - timedelta(hours=2), 3, ph=7.0)
    await _site(db_session, "NEW")
    db_session.add(Site(uid="OFF", name="IPAL OFF", company_name="PT A", is_active=False))
    await db_session.commit()

    rows = await _overview(client, headers)
    assert set(rows) == {"DEAD", "STUCK", "NEW"}            # a site switched off is not watched
    assert rows["DEAD"]["logger"]["state"] == "down" and rows["DEAD"]["logger"]["findings"][0]["code"] == "down"
    assert {sensor["state"] for sensor in rows["DEAD"]["sensors"] if sensor["value"] is not None} == {"unknown"}
    assert rows["STUCK"]["logger"]["state"] == "normal"
    assert rows["STUCK"]["silent"].startswith("Logger hidup, tetapi datanya belum terkirim sejak ")
    assert (rows["NEW"]["last_data_at"], rows["NEW"]["silent"], rows["NEW"]["sensors"]) == (None, None, [])
    assert "Yang tampil" not in rows["DEAD"]["silent"]


@pytest.mark.anyio
async def test_one_failing_diagnosis_does_not_hide_the_other_sites(client, db_session, monkeypatch):
    headers = await _login(client, db_session)
    for uid in ("A", "B"):
        _readings(db_session, await _site(db_session, uid, heartbeat=_now()), _now(), 2, ph=[7.0, 7.1])
    await db_session.commit()
    real = logger_incidents.diagnose

    def diagnose(inp, now):
        if inp.uid == "A":
            raise ValueError("boom")
        return real(inp, now)

    monkeypatch.setattr(logger_incidents, "diagnose", diagnose)
    rows = await _overview(client, headers)
    assert (rows["A"]["logger"]["state"], rows["B"]["logger"]["state"]) == ("unknown", "normal")
    states = {row["site_uid"]: row["state"] for row in (await client.get("/logger/diagnosis", headers=headers)).json()}
    assert states == {"A": "unknown", "B": "normal"}


@pytest.mark.anyio
@pytest.mark.parametrize("role", ["operator", "viewer"])
async def test_the_overview_is_for_admins_only(client, db_session, role):
    headers = await _login(client, db_session, role)
    assert (await client.get("/overview", headers=headers)).status_code == 403


@pytest.mark.anyio
async def test_the_day_starts_at_the_sites_own_midnight(client, db_session):
    headers = await _login(client, db_session)
    for uid, tz in (("WIB", "Asia/Jakarta"), ("WITA", "Asia/Makassar")):
        _readings(db_session, await _site(db_session, uid, tz, heartbeat=_now()), _now() - timedelta(minutes=10), 1, tss=50.0)
    await db_session.commit()

    rows = await _overview(client, headers)
    for uid, tz in (("WIB", "Asia/Jakarta"), ("WITA", "Asia/Makassar")):
        elapsed = _minutes_of(tz)
        if elapsed < 15:
            pytest.skip("the reading would belong to yesterday")
        today = rows[uid]["today"]
        # All since midnight but the last 10 minutes, which still wait for the hourly send.
        assert today["actual"] == 1 and abs(today["expected"] - (elapsed - 10) / 2) <= 1.5
        assert today["waiting"] in (4, 5) and today["missing"] == today["expected"] - 1
        assert today["late"] == today["marked"] == 0 and today["expected_total"] == 720
