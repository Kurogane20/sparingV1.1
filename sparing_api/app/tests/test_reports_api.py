"""GET /reports/generate: whole local days, what is missing and why, and the
episodes outside the limits."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.core.security import hash_password
from app.models.models import Alert, AlertRule, LoggerIncident, SensorData, Site, User
from app.utils.period_report import group_episodes

START = datetime(2026, 7, 1, 17, tzinfo=timezone.utc)   # 2 Jul 00:00 WIB
DAY = 24 * 60


def at(minute):
    return START + timedelta(minutes=minute)


def moment(text):
    parsed = datetime.fromisoformat(text)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


async def _site(db, rows, *, created_at=at(-30 * DAY), rules=(("ph", 6, 9), ("tss", None, 200))):
    site = Site(uid="R", name="IPAL", company_name="C", timezone="Asia/Jakarta", is_active=True, created_at=created_at)
    db.add_all([site, User(name="Budi", email="r@example.com", password_hash=hash_password("Secret123"), role="admin", is_active=True)])
    await db.flush()
    db.add_all([AlertRule(site_id=site.id, field=f, danger_min=low, danger_max=high, is_active=True) for f, low, high in rules])
    db.add_all([SensorData(site_id=site.id, ts=at(minute), **values) for minute, values in rows])
    await db.commit()
    return site


def every_2_minutes(first, last, **values):
    return [(minute, values) for minute in range(first, last, 2)]


async def _get(client, first="2026-07-02", last="2026-07-02", uid="R"):
    token = (await client.post("/auth/login", json={"email": "r@example.com", "password": "Secret123"})).json()["access_token"]
    return await client.get("/reports/generate", headers={"Authorization": f"Bearer {token}"},
                            params={"site_uid": uid, "period_from": first, "period_to": last})


@pytest.mark.anyio
async def test_the_report_covers_whole_local_days_with_the_figures_of_analisis(client, db_session):
    await _site(db_session, [
        (-60, {"ph": 8.8}),                                                                    # 1 Jul 23:00 WIB
        (0, {"ph": 7.0, "noise": 60}), (2, {"ph": 13, "op_status": -3}),
        (4, {"ph": 12, "quality_flag": "sensor_error", "quality_fields": ",ph,"}),
        (6, {"ph": 9.5}), (DAY - 2, {"ph": 7.2}), (DAY, {"ph": 7.4}),                          # 3 Jul 00:00 WIB
    ])
    report = (await _get(client)).json()
    assert report["site"] == {"uid": "R", "name": "IPAL", "company_name": "C", "timezone": "Asia/Jakarta"}
    assert (moment(report["date_from"]), moment(report["date_to"]), report["expected_per_hour"]) == (START, at(DAY), 30)
    assert (report["received"], report["delivery"]["marked"]) == (4, 1)
    assert list(report["fields"]) == ["ph"]                         # water only: no noise
    ph = report["fields"]["ph"]
    assert (ph["count"], ph["doubtful"], ph["breach"], ph["max"]["value"]) == (3, 1, 1, 9.5)
    assert [(e["field"], e["peak"], e["limit"], e["above"], e["count"]) for e in report["episodes"]] == [("ph", 9.5, 9, True, 1)]


@pytest.mark.anyio
async def test_nothing_received_is_not_reported_as_fine(client, db_session):
    await _site(db_session, [])
    report = (await _get(client)).json()
    assert (report["received"], report["fields"], report["hours"], report["episodes"]) == (0, {}, [], [])
    assert report["delivery"] == {"missing": 720, "waiting": 0, "marked": 0, "pct": 0}
    assert [(gap["from"], gap["to"], gap["missing"], gap["cause"]) for gap in report["gaps"]] == [(None, None, 720, None)]


@pytest.mark.anyio
async def test_silences_carry_the_cause_and_the_note_a_person_wrote(client, db_session):
    site = await _site(db_session, [
        *every_2_minutes(-60, 60, ph=7), *every_2_minutes(66, 120, ph=7),   # a short silence of 2 readings
        *every_2_minutes(300, 600, ph=7),                                    # 3 hours, the logger went down
        *every_2_minutes(DAY + 60, DAY + 70, ph=7),                          # silent until after the period
    ])
    user = await db_session.scalar(select(User.id))
    alarm = Alert(site_id=site.id, field="logger_down", value=1, threshold_type="danger", status="resolved",
                  triggered_at=at(130), followup_note="Adaptor diganti.", followup_by_user_id=user)
    db_session.add(alarm)
    await db_session.flush()
    db_session.add_all([
        LoggerIncident(site_id=site.id, kind="down", started_at=at(118), ended_at=at(300), cause="power_or_crash", alert_id=alarm.id),
        LoggerIncident(site_id=site.id, kind="down", started_at=at(598), ended_at=at(DAY + 60), cause="unknown"),
    ])
    await db_session.commit()
    report = (await _get(client)).json()
    assert [(moment(g["from"]), moment(g["to"]), g["missing"], g["cause"], g["note"]) for g in report["gaps"]] == [
        (at(118), at(300), 90, "Logger mati mendadak (listrik padam atau aplikasi berhenti)", "Adaptor diganti."),
        (at(598), at(DAY + 60), 420, None, None)]                            # only the readings of this day
    assert report["short_gaps"] == {"count": 1, "missing": 3}
    assert (report["received"], report["delivery"]["missing"]) == (207, 513)
    assert report["delivery"]["pct"] == round(207 / 7.2, 1)


@pytest.mark.anyio
async def test_a_note_the_server_wrote_itself_is_left_out(client, db_session):
    site = await _site(db_session, [*every_2_minutes(0, 60, ph=7), *every_2_minutes(300, DAY, ph=7)])
    alarm = Alert(site_id=site.id, field="logger_down", value=1, threshold_type="danger", status="resolved",
                  triggered_at=at(70), followup_note="Pulih otomatis: Internet lokasi putus.")
    db_session.add(alarm)
    await db_session.flush()
    db_session.add(LoggerIncident(site_id=site.id, kind="down", started_at=at(58), ended_at=at(300), cause="internet", alert_id=alarm.id))
    await db_session.commit()
    gap, = (await _get(client)).json()["gaps"]
    assert (gap["cause"], gap["note"]) == ("Internet lokasi putus, dan datanya tidak menyusul", None)


@pytest.mark.anyio
async def test_a_site_owes_nothing_from_before_it_existed(client, db_session):
    await _site(db_session, every_2_minutes(600, DAY, ph=7), created_at=at(600))
    report = (await _get(client)).json()
    assert (report["delivery"], report["gaps"]) == ({"missing": 0, "waiting": 0, "marked": 0, "pct": 100}, [])
    assert moment(report["due_from"]) == at(600)


@pytest.mark.anyio
async def test_a_running_day_waits_for_the_next_hourly_round(client, db_session):
    now = datetime.now(timezone.utc)
    today = (now + timedelta(hours=7)).date()
    begin = datetime(today.year, today.month, today.day, tzinfo=timezone.utc) - timedelta(hours=7)
    passed = int((now - begin).total_seconds() // 120)
    readings = [(int((begin - START).total_seconds() // 60) + 2 * i, {"ph": 7}) for i in range(-30, passed - 9)]
    await _site(db_session, readings, created_at=begin - timedelta(days=3))
    report = (await _get(client, today.isoformat(), (today + timedelta(days=3)).isoformat())).json()
    assert report["delivery"]["missing"] == 0 and report["gaps"] == []
    assert 0 < report["delivery"]["waiting"] <= 11
    assert abs(moment(report["date_to"]) - now) < timedelta(minutes=1)


@pytest.mark.anyio
async def test_only_a_sensible_period(client, db_session):
    await _site(db_session, [])
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=2)).date().isoformat()
    for first, last in (("2026-07-03", "2026-07-02"), ("2026-03-01", "2026-06-01"), (tomorrow, tomorrow)):
        assert (await _get(client, first, last)).status_code == 400, (first, last)
    assert (await _get(client, "2026-03-01", "2026-05-31")).status_code == 200
    assert (await _get(client, "2026-02-31")).status_code == 422
    assert (await _get(client, uid="X")).status_code == 404


def test_readings_outside_the_limits_become_episodes():
    assert group_episodes([], 6, 9) == []
    # One continuous episode, then a new one after a long gap.
    first, second = group_episodes([(at(0), 250), (at(2), 260), (at(4), 255), (at(40), 300)], None, 200)
    assert first == {"from": at(0), "to": at(4), "count": 3, "above": True, "peak": 260, "limit": 200}
    assert (second["count"], second["peak"]) == (1, 300)
    # The other side of the limits is another episode; its peak is the lowest value.
    low, high = group_episodes([(at(0), 5.0), (at(2), 5.5), (at(4), 9.5)], 6, 9)
    assert (low["above"], low["peak"], low["limit"]) == (False, 5.0, 6)
    assert (high["above"], high["peak"], high["limit"]) == (True, 9.5, 9)
