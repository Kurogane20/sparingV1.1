"""What the dashboard says about each sensor (app/utils/sensor_condition.py)."""
from datetime import datetime, timedelta, timezone

import pytest

from app.core.security import hash_password
from app.models.models import LoggerStatus, SensorData, SensorHealth, Site, User
from app.utils.sensor_condition import sensor_conditions

NOW = datetime(2026, 12, 24, 2, 30, tzinfo=timezone.utc)   # 09:30 WIB
LAST = NOW - timedelta(minutes=20)                         # 09:10 WIB, the newest reading
MOVING = {"ph": lambda i: 7.0 + i % 3 / 10, "tss": lambda i: 20.0 + i % 4, "debit": lambda i: 1.0 + i % 2 / 10}


async def _site(db, uid="K-1"):
    site = Site(uid=uid, name=uid, company_name="C", is_active=True)
    db.add(site)
    await db.commit()
    await db.refresh(site)
    return site


async def _readings(db, site, last=LAST, count=40, **fixed):
    """`count` readings up to `last`; `fixed` holds one parameter on a value."""
    for i in range(count):
        values = {field: make(i) for field, make in MOVING.items()} | {"cod": 0.0, "nh3n": None} | fixed
        db.add(SensorData(site_id=site.id, ts=last - timedelta(minutes=2 * i), **values))
    await db.commit()


async def _logger(db, site, heartbeat=NOW - timedelta(minutes=1), **status):
    db.add(LoggerStatus(site_id=site.id, state="alive", last_heartbeat_at=heartbeat, **status))
    await db.commit()


async def _found(db, site):
    return {row["field"]: row for row in (await sensor_conditions(db, site, NOW))["sensors"]}


@pytest.mark.anyio
async def test_a_sensor_that_reads_and_moves_is_normal(db_session):
    site = await _site(db_session)
    await _readings(db_session, site)
    await _logger(db_session, site, ph_ok=True)

    ph = (await _found(db_session, site))["ph"]

    assert (ph["state"], ph["text"], ph["hint"]) == ("ok", "Terbaca normal", None)
    assert (ph["value"], ph["ts"]) == (7.0, LAST)


@pytest.mark.anyio
async def test_an_optional_sensor_that_never_reported_is_not_installed_whatever_the_logger_says(db_session):
    site = await _site(db_session)
    await _readings(db_session, site)
    await _logger(db_session, site, cod_ok=False, sensor_fail_since=NOW - timedelta(days=3))

    found = await _found(db_session, site)

    for field in ("cod", "nh3n"):
        assert (found[field]["state"], found[field]["text"], found[field]["value"]) == ("not_installed", "Tidak terpasang", None)


@pytest.mark.anyio
async def test_a_debit_of_zero_is_no_flow_not_a_fault(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, debit=0.0)

    debit = (await _found(db_session, site))["debit"]

    assert (debit["state"], debit["text"], debit["value"]) == ("idle", "Tidak ada aliran selama 1 jam 18 menit", 0.0)


@pytest.mark.anyio
async def test_a_value_that_stands_still_is_judged_by_the_limit_of_its_parameter(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, tss=12.5, ph=7.2)

    found = await _found(db_session, site)

    assert (found["tss"]["state"], found["tss"]["text"]) == ("problem", "Nilai tidak berubah selama 1 jam 18 menit")
    assert "TSS" in found["tss"]["hint"]
    assert found["ph"]["state"] == "ok"       # calm water: pH may stand still for hours


@pytest.mark.anyio
async def test_a_standstill_longer_than_the_lookback_is_not_given_a_length(db_session):
    site = await _site(db_session)
    for i in range(8 * 24 + 1):
        db_session.add(SensorData(site_id=site.id, ts=LAST - timedelta(hours=i), ph=7.0, tss=3.0, debit=0.0))
    await db_session.commit()

    found = await _found(db_session, site)

    assert found["tss"]["text"] == "Nilai tidak berubah selama lebih dari 7 hari"
    assert found["debit"]["text"] == "Tidak ada aliran selama lebih dari 7 hari"


@pytest.mark.anyio
async def test_a_value_that_cannot_be_is_a_problem_and_comes_first(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, debit=-3.0)

    found = await sensor_conditions(db_session, site, NOW)
    rows = found["sensors"]

    assert found["note"] is None
    assert (rows[0]["field"], rows[0]["state"], rows[0]["text"]) == ("debit", "problem", "Nilai tidak wajar")
    assert rows[0]["hint"] == "Wajarnya 0–1000. Periksa sensor Debit."
    assert [row["field"] for row in rows[1:]] == ["ph", "tss", "cod", "nh3n"]


@pytest.mark.anyio
async def test_a_jump_in_the_newest_reading_is_named(db_session):
    site = await _site(db_session)
    await _readings(db_session, site)
    db_session.add(SensorHealth(site_id=site.id, field="tss", status="warning", anomaly_type="spike",
                                reason="Lonjakan tss: 400.0 (median 21.00)", last_value=400.0, updated_at=LAST))
    db_session.add(SensorHealth(site_id=site.id, field="ph", status="warning", anomaly_type="spike",
                                reason="x", last_value=9.0, updated_at=LAST - timedelta(hours=1)))
    await db_session.commit()

    found = await _found(db_session, site)

    assert (found["tss"]["state"], found["tss"]["text"]) == ("problem", "Bacaan terakhir melonjak")
    assert found["ph"]["state"] == "ok"       # that jump was an hour ago


@pytest.mark.anyio
async def test_a_sensor_the_logger_cannot_read_has_failed(db_session):
    site = await _site(db_session)
    await _readings(db_session, site)
    await _logger(db_session, site, ph_ok=False, tss_ok=True, sensor_fail_since=NOW - timedelta(minutes=80))

    found = await _found(db_session, site)

    assert (found["ph"]["state"], found["ph"]["text"]) == ("problem", "Gagal dibaca sejak 08:10 WIB")
    assert found["ph"]["hint"] == "Periksa kabel atau sensor pH."
    assert found["tss"]["state"] == "ok"


@pytest.mark.anyio
async def test_the_start_of_a_failure_is_left_out_when_it_may_be_another_sensors(db_session):
    """The logger keeps one start for all sensors, and an unfitted COD "fails" for months."""
    site = await _site(db_session)
    await _readings(db_session, site)
    await _logger(db_session, site, ph_ok=False, cod_ok=False, sensor_fail_since=NOW - timedelta(days=30))

    assert (await _found(db_session, site))["ph"]["text"] == "Gagal dibaca"


@pytest.mark.anyio
@pytest.mark.parametrize("status", [
    {"sensor_fail_since": NOW - timedelta(minutes=5)},                                          # one missed round
    {"sensor_fail_since": NOW - timedelta(hours=2), "heartbeat": NOW - timedelta(minutes=30)},  # an old report
])
async def test_a_short_or_outdated_failure_report_does_not_count(db_session, status):
    site = await _site(db_session)
    await _readings(db_session, site)
    await _logger(db_session, site, ph_ok=False, **status)

    assert (await _found(db_session, site))["ph"]["state"] == "ok"


@pytest.mark.anyio
async def test_sensors_of_a_dead_logger_are_unknown_not_normal(db_session):
    site = await _site(db_session)
    last = datetime(2026, 12, 9, 18, 36, tzinfo=timezone.utc)
    await _readings(db_session, site, last=last, tss=1.0)
    await _logger(db_session, site, heartbeat=last + timedelta(minutes=20), ph_ok=True, tss_ok=True)

    found = await _found(db_session, site)

    assert (await sensor_conditions(db_session, site, NOW))["note"] == "Logger mati sejak 10 Des 01:56 WIB. Yang tampil adalah bacaan terakhirnya."
    assert (found["ph"]["state"], found["ph"]["text"]) == ("unknown", "Tidak diketahui")
    assert found["ph"]["hint"] is None
    assert found["tss"]["hint"] == "Sebelum itu: nilai tidak berubah selama 1 jam 18 menit"
    assert (found["tss"]["value"], found["tss"]["ts"]) == (1.0, last)
    assert found["cod"]["state"] == "not_installed"


@pytest.mark.anyio
async def test_a_site_without_a_logger_report_names_its_last_reading(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, last=datetime(2026, 7, 14, 21, 23, tzinfo=timezone.utc))

    found = await sensor_conditions(db_session, site, NOW)

    assert found["note"] == "Tidak ada data sejak 15 Jul 04:23 WIB. Yang tampil adalah bacaan terakhirnya."
    assert found["sensors"][0]["text"] == "Tidak diketahui"


@pytest.mark.anyio
async def test_a_living_logger_whose_data_does_not_arrive(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, last=NOW - timedelta(hours=3))
    await _logger(db_session, site, ph_ok=True, tss_ok=False, sensor_fail_since=NOW - timedelta(hours=1))

    found = await _found(db_session, site)

    assert (await sensor_conditions(db_session, site, NOW))["note"] == (
        "Logger hidup, tetapi datanya belum terkirim sejak 06:30 WIB. Yang tampil adalah bacaan terakhirnya.")
    assert (found["ph"]["state"], found["ph"]["text"]) == ("unknown", "Tidak diketahui")
    assert found["tss"]["text"] == "Gagal dibaca sejak 08:30 WIB"


@pytest.mark.anyio
@pytest.mark.parametrize("op_status, state, text", [
    (-2, "idle", "Sedang kalibrasi"), (-1, "idle", "Alat berhenti"), (-3, "problem", "Alat dilaporkan rusak"),
])
async def test_an_operational_marker_says_so(db_session, op_status, state, text):
    site = await _site(db_session)
    await _readings(db_session, site)
    db_session.add(SensorData(site_id=site.id, ts=LAST + timedelta(minutes=2), op_status=op_status))
    await db_session.commit()

    found = await _found(db_session, site)

    assert (found["ph"]["state"], found["ph"]["text"], found["ph"]["value"]) == (state, text, 7.0)
    assert found["cod"]["state"] == "not_installed"


@pytest.mark.anyio
async def test_a_core_sensor_without_a_value_says_so(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, ph=None)

    ph = (await _found(db_session, site))["ph"]

    assert (ph["state"], ph["text"], ph["value"], ph["ts"]) == ("problem", "Tidak ada nilai selama 7 hari terakhir", None, None)


@pytest.mark.anyio
async def test_a_site_without_readings_has_no_rows(db_session):
    assert await sensor_conditions(db_session, await _site(db_session), NOW) == {"why": None, "note": None, "sensors": []}


@pytest.mark.anyio
async def test_the_endpoint_gives_the_rows_of_the_site(client, db_session):
    site = await _site(db_session, "K-API")
    last = datetime.now(timezone.utc) - timedelta(minutes=10)
    await _readings(db_session, site, last=last)
    db_session.add(User(name="A", email="k@example.com", password_hash=hash_password("Secret123"), role="admin", is_active=True))
    await db_session.commit()
    token = (await client.post("/auth/login", json={"email": "k@example.com", "password": "Secret123"})).json()["access_token"]

    res = await client.get("/sites/K-API/sensor-condition", headers={"Authorization": f"Bearer {token}"})

    assert res.status_code == 200
    assert res.json()["note"] is None
    first = res.json()["sensors"][0]
    assert set(first) == {"field", "state", "text", "hint", "value", "ts"}
    assert (first["field"], first["state"]) == ("ph", "ok")
    assert datetime.fromisoformat(first["ts"].replace("Z", "+00:00")).utcoffset() == timedelta(0)
