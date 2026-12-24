"""A value that does not move: when it is worth a remark, and how it is worded."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.core.security import hash_password
from app.models.models import Alert, OperationalRule, SensorData, SensorHealth, Site, User
from app.utils.anomaly_engine import check_flatline, detect_realtime
from app.utils.time import as_utc

BASE = datetime(2026, 12, 22, 0, 0, tzinfo=timezone.utc)


def _samples(minutes, value, step=2):
    return [(BASE + timedelta(minutes=m), value) for m in range(0, minutes + 1, step)]


# ── The rule ────────────────────────────────────────────────────────

def test_ph_may_stand_still_for_hours():
    assert check_flatline(_samples(11 * 60 + 58, 7.86), "ph") is None
    result = check_flatline(_samples(12 * 60, 7.86), "ph")
    assert (result.anomaly_type, result.severity) == ("flatline", "warning")
    assert result.reason == "Nilai pH tidak berubah selama 12 jam (tetap 7,86)"


def test_other_parameters_keep_the_short_limit():
    assert check_flatline(_samples(14, 1.3), "tss") is None
    assert check_flatline(_samples(16, 1.3), "tss").reason == (
        "Nilai TSS tidak berubah selama 16 menit (tetap 1,30 mg/L)")


def test_a_slow_debit_may_stand_still_for_three_hours():
    assert check_flatline(_samples(178, 2.46), "debit") is None
    assert check_flatline(_samples(180, 2.46), "debit").reason == (
        "Nilai Debit tidak berubah selama 3 jam (tetap 2,46 m³/menit)")


def test_a_debit_of_zero_is_no_sensor_fault():
    assert check_flatline(_samples(600, 0.0), "debit") is None


def test_a_long_silence_ends_the_run():
    """Nobody knows what the value did while no data came in."""
    late = [(ts + timedelta(hours=9), value) for ts, value in _samples(240, 7.86)]
    assert check_flatline(_samples(240, 7.86) + late, "ph") is None


# ── Incoming readings ───────────────────────────────────────────────

async def _site(db, uid):
    site = Site(uid=uid, name=uid, company_name="C", timezone="UTC", is_active=True, created_at=BASE - timedelta(days=30))
    db.add(site)
    await db.commit()
    return site


async def _burst(db, monkeypatch, site, hour, **values):
    """One hourly delivery of 30 readings, two minutes apart."""
    class Session:
        async def __aenter__(self):
            return db

        async def __aexit__(self, *args):
            return False

    monkeypatch.setattr("app.core.db.SessionLocal", lambda: Session())
    readings = [{"ts": BASE + timedelta(hours=hour, minutes=2 * i), **values} for i in range(30)]
    db.add_all([SensorData(site_id=site.id, **{**r, "ts": r["ts"].replace(tzinfo=None)}) for r in readings])
    await db.commit()
    await detect_realtime(site.id, site.uid, None, readings)


async def _marked(db, site):
    return (await db.execute(select(SensorData.ts, SensorData.quality_fields).where(
        SensorData.site_id == site.id, SensorData.quality_flag.isnot(None)).order_by(SensorData.ts))).all()


@pytest.mark.anyio
async def test_calm_water_is_not_marked_but_a_stuck_ph_is(db_session, monkeypatch):
    site = await _site(db_session, "STILL-PH")
    for hour in range(12):
        await _burst(db_session, monkeypatch, site, hour, ph=7.86)
    assert await _marked(db_session, site) == []
    assert (await db_session.execute(select(Alert))).scalars().all() == []

    for hour in (12, 13):
        await _burst(db_session, monkeypatch, site, hour, ph=7.86)
    assert [(as_utc(ts), fields) for ts, fields in await _marked(db_session, site)] == [
        (BASE + timedelta(hours=hour, minutes=58), ",ph,") for hour in (12, 13)]
    alert = (await db_session.execute(select(Alert))).scalar_one()
    assert (alert.threshold_type, alert.detail) == (
        "warning", "Nilai pH tidak berubah selama 12 jam 58 menit (tetap 7,86)")


@pytest.mark.anyio
async def test_no_flow_is_neither_marked_nor_an_alarm(db_session, monkeypatch):
    site = await _site(db_session, "STILL-ZERO")
    for hour in range(3):
        await _burst(db_session, monkeypatch, site, hour, debit=0.0)
    assert await _marked(db_session, site) == []
    assert (await db_session.execute(select(Alert))).scalars().all() == []
    health = (await db_session.execute(select(SensorHealth))).scalar_one()
    assert health.status == "ok"


# ── The dashboard ───────────────────────────────────────────────────

async def _dashboard(client, db, site, start, end, fields="ph,tss,debit"):
    if not (await db.execute(select(User).where(User.email == "still@example.com"))).scalar_one_or_none():
        db.add(User(name="A", email="still@example.com", password_hash=hash_password("Secret123"), role="admin", is_active=True))
        await db.commit()
    token = (await client.post("/auth/login", json={"email": "still@example.com", "password": "Secret123"})).json()["access_token"]
    res = await client.get("/analytics/timeseries", headers={"Authorization": f"Bearer {token}"}, params={
        "site_uid": site.uid, "date_from": start.isoformat(), "date_to": end.isoformat(), "fields": fields})
    assert res.status_code == 200, res.text
    return res.json()


def _events(body):
    return [(e["type"], e["field"], e["severity"], e["label"], e["ts"], e["end_ts"])
            for e in body["events"] if e["type"] != "data_gap"]


def _hours(hour, minute=0):
    return (BASE + timedelta(hours=hour, minutes=minute)).isoformat().replace("+00:00", "Z")


async def _rows(db, site, field, values, flagged=(), flag="sensor_error"):
    """One reading every two minutes; `flagged` holds the marked positions."""
    db.add_all([SensorData(
        site_id=site.id, ts=(BASE + timedelta(minutes=2 * i)).replace(tzinfo=None), **{field: value},
        quality_flag=flag if i in flagged else None, quality_fields=f",{field}," if i in flagged else None,
    ) for i, value in enumerate(values)])
    await db.commit()


HOURLY = range(29, 5000, 30)   # the last reading of each delivery, where the mark is put


@pytest.mark.anyio
async def test_hourly_marks_of_one_standstill_are_one_event(client, db_session):
    site = await _site(db_session, "DASH-STILL")
    # 2 h of movement, then the same value from 02:00 up to 16:58
    await _rows(db_session, site, "ph", [7.0 + i % 5 / 10 for i in range(60)] + [7.86] * 450,
                flagged=[i for i in HOURLY if i >= 420])
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(hours=17))
    assert _events(body) == [(
        "still_value", "ph", "warning", "Nilai pH tidak berubah selama 14 jam 58 menit (tetap 7,86)",
        _hours(2), _hours(16, 58))]
    stat = body["statistics"]["ph"]
    assert (stat["status"], stat["status_label"], stat["status_reason"], stat["status_severity"]) == (
        "warning", "Nilai Tidak Berubah", "still_value", "warning")

    # A shorter period still tells how long it really lasts.
    body = await _dashboard(client, db_session, site, BASE + timedelta(hours=16), BASE + timedelta(hours=17))
    assert _events(body) == [(
        "still_value", "ph", "warning", "Nilai pH tidak berubah selama 14 jam 58 menit (tetap 7,86)",
        _hours(2), _hours(16, 58))]


@pytest.mark.anyio
@pytest.mark.parametrize("field,value,count", [("ph", 7.86, 150), ("debit", 2.46, 60)])
async def test_marks_of_the_old_fifteen_minute_rule_no_longer_count(client, db_session, field, value, count):
    site = await _site(db_session, "DASH-OLD")
    await _rows(db_session, site, field, [value] * count, flagged=range(29, count, 30))
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=2 * count))
    assert _events(body) == []
    stat = body["statistics"][field]
    assert (stat["status"], stat["current_quality"], stat["count"], stat["flagged_count"]) == ("normal", "valid", count, 0)


@pytest.mark.anyio
async def test_another_field_of_the_row_keeps_its_mark(client, db_session):
    site = await _site(db_session, "DASH-TWO")
    db_session.add_all([SensorData(
        site_id=site.id, ts=(BASE + timedelta(minutes=2 * i)).replace(tzinfo=None), ph=7.86, tss=1.3,
        quality_flag="sensor_error" if i == 29 else None, quality_fields=",ph,tss," if i == 29 else None) for i in range(30)])
    await db_session.commit()
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(hours=1))
    assert [(field, label) for _, field, _, label, _, _ in _events(body)] == [
        ("tss", "Nilai TSS tidak berubah selama 58 menit (tetap 1,30 mg/L)")]
    assert body["statistics"]["ph"]["flagged_count"] == 0
    assert body["statistics"]["tss"]["flagged_count"] == 1


@pytest.mark.anyio
@pytest.mark.parametrize("flagged", [[], [59, 89]])   # marks of the old rule change nothing
async def test_a_debit_of_zero_reads_no_flow(client, db_session, flagged):
    site = await _site(db_session, "DASH-ZERO")
    await _rows(db_session, site, "debit", [1.2 + i % 7 / 10 for i in range(30)] + [0.0] * 60, flagged=flagged)
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(hours=3))
    assert _events(body) == [(
        "no_flow", "debit", "info", "Tidak ada aliran selama 1 jam 58 menit", _hours(1), _hours(2, 58))]
    stat = body["statistics"]["debit"]
    assert (stat["status"], stat["status_label"], stat["flow_state"], stat["current_quality"], stat["count"]) == (
        "no_flow", "Tidak Ada Aliran", "no_flow", "valid", 90)


@pytest.mark.anyio
async def test_a_short_zero_is_no_event(client, db_session):
    site = await _site(db_session, "DASH-BLIP")
    await _rows(db_session, site, "debit", [1.2, 1.3, 0.0, 0.0, 1.4, 1.2])
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=12))
    assert _events(body) == []


@pytest.mark.anyio
async def test_a_configured_flow_rule_speaks_for_itself(client, db_session):
    site = await _site(db_session, "DASH-RULE")
    db_session.add(OperationalRule(site_id=site.id, field="debit", rule_type="flow_state", is_active=True, hold_seconds=0,
                                   cooldown_seconds=0, no_flow_threshold=0.1, low_flow_threshold=0.5, recovery_threshold=0.8))
    await _rows(db_session, site, "debit", [1.2] * 5 + [0.0] * 40)
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=90))
    assert [label for kind, _, _, label, _, _ in _events(body) if kind == "no_flow"] == ["Tidak ada aliran"]


@pytest.mark.anyio
async def test_values_that_cannot_be_are_named_and_grouped(client, db_session):
    site = await _site(db_session, "DASH-WILD")
    await _rows(db_session, site, "ph", [7.0, 7.1, 13.0, 13.2, 13.1, 7.0, 7.1], flagged=[2, 3, 4])
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=14))
    assert _events(body) == [("sensor_error", "ph", "critical", "Nilai pH tidak wajar", _hours(0, 4), _hours(0, 8))]


@pytest.mark.anyio
async def test_a_mark_without_a_known_cause_is_doubtful(client, db_session):
    """A jump that shares its row with another field's error leaves no trace of its own."""
    site = await _site(db_session, "DASH-DOUBT")
    await _rows(db_session, site, "tss", [20.0, 21.0, 300.0, 20.0], flagged=[2])
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=8))
    assert _events(body) == [("sensor_error", "tss", "warning", "Nilai TSS diragukan", _hours(0, 4), None)]


@pytest.mark.anyio
async def test_a_jump_is_named(client, db_session):
    site = await _site(db_session, "DASH-JUMP")
    await _rows(db_session, site, "tss", [20.0, 21.0, 300.0, 20.0], flagged=[2], flag="anomaly")
    body = await _dashboard(client, db_session, site, BASE, BASE + timedelta(minutes=8))
    assert [(kind, label) for kind, _, _, label, _, _ in _events(body)] == [("sensor_anomaly", "Lonjakan TSS")]
