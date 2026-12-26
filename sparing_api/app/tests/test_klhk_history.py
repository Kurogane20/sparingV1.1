"""The history of packages sent to KLHK: what loggers report, and what the web reads."""
import json
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from sqlalchemy import select

from app.core.security import hash_password
from app.models.models import KlhkDelivery, LoggerEvent, LoggerStatus, Site, User, ViewerSite
from app.utils.klhk_history import parse

NOW = datetime.now(timezone.utc).replace(microsecond=0)
START = int((NOW - timedelta(hours=5)).timestamp())
HOUR = 58 * 60    # 30 readings, two minutes apart

_uid = 0


def told(first=START, result="sent", at=None, reason="", info="", to=None, **extra):
    """One event as the logger sends it."""
    global _uid
    _uid += 1
    to = to or first + HOUR
    detail = {"from": first, "to": to, "rows": 30, "result": result, "reason": reason, "info": info, **extra}
    return {"event_uid": f"k-{_uid}", "type": "klhk_send", "ts": at or to + 5, "severity": "info", "detail": json.dumps(detail)}


async def _site(db, uid="LOG-1"):
    site = Site(uid=uid, name=uid, company_name="C", is_active=True, device_secret=f"s3cret-{uid}")
    db.add(site)
    await db.commit()
    return site


async def _report(client, *events, uid="LOG-1"):
    token = jwt.encode({"uid": uid, "events": list(events)}, f"s3cret-{uid}", algorithm="HS256")
    res = await client.post("/logger/events", json={"token": token})
    assert res.status_code == 200, res.text
    return res.json()


async def _login(client, db, role, *sites):
    user = User(name=role, email=f"{role}@example.com", password_hash=hash_password("Secret123"), role=role, is_active=True)
    db.add(user)
    await db.flush()
    db.add_all([ViewerSite(user_id=user.id, site_id=site.id) for site in sites])
    await db.commit()
    answer = (await client.post("/auth/login", json={"email": user.email, "password": "Secret123"})).json()
    return {"Authorization": f"Bearer {answer['access_token']}"}


async def _read(client, headers, **params):
    res = await client.get("/logger/klhk", headers=headers, params={"site_uid": "LOG-1", **params})
    assert res.status_code == 200, res.text
    return res.json()


@pytest.mark.anyio
async def test_a_package_gets_one_row_and_no_line_in_the_event_log(client, db_session):
    await _site(db_session)
    assert await _report(client, told()) == {"ok": True, "accepted": 1, "duplicates": 0}
    (row,) = (await db_session.execute(select(KlhkDelivery))).scalars()
    assert (row.state, row.readings, row.reason, row.parts) == ("sent", 30, None, None)
    assert (await db_session.execute(select(LoggerEvent))).scalars().all() == []


@pytest.mark.anyio
async def test_a_package_from_the_queue_arrives_late_and_keeps_why(client, db_session):
    await _site(db_session)
    end = START + HOUR
    await _report(client, told(result="waiting", at=end + 5, reason="no_internet"))
    headers = await _login(client, db_session, "admin")
    (item,) = (await _read(client, headers))["items"]
    assert (item["state"], item["sent_at"], item["late"], item["reason"]) == ("waiting", None, False, "no_internet")

    await _report(client, told(at=end + 3 * 3600))
    (item,) = (await _read(client, headers))["items"]
    assert (item["state"], item["late"], item["reason"]) == ("sent", True, "no_internet")
    assert item["sent_at"] == datetime.fromtimestamp(end + 3 * 3600, tz=timezone.utc).isoformat()


@pytest.mark.anyio
@pytest.mark.parametrize("together", [True, False])
async def test_news_in_the_wrong_order_never_takes_a_delivery_back(client, db_session, together):
    await _site(db_session)
    end = START + HOUR
    events = [told(at=end + 7200), told(result="rejected", at=end + 3600, reason="refused"),
              told(result="waiting", at=end + 5, reason="timeout"), told(at=end + 9000)]
    if together:
        await _report(client, *events)
    else:
        for event in events:
            await _report(client, event)
        await _report(client, *events)    # and once more after a lost answer
    (row,) = (await db_session.execute(select(KlhkDelivery))).scalars()
    assert row.state == "sent"
    assert row.sent_at.replace(tzinfo=timezone.utc).timestamp() == end + 7200
    assert row.tried_at.replace(tzinfo=timezone.utc).timestamp() == end + 5


@pytest.mark.anyio
async def test_a_refused_package_can_still_be_delivered_by_hand(client, db_session):
    await _site(db_session)
    await _report(client, told(result="rejected", reason="refused", info="HTTP 400 | uid"))
    await _report(client, told(result="waiting", reason="timeout"))
    (row,) = (await db_session.execute(select(KlhkDelivery))).scalars()
    assert (row.state, row.reason, row.info) == ("rejected", "refused", "HTTP 400 | uid")
    await _report(client, told())
    await db_session.refresh(row)
    assert row.state == "sent"


@pytest.mark.anyio
async def test_a_night_without_power_stays_a_hole(client, db_session):
    await _site(db_session)
    end = START + 4 * 3600
    parts = [[START, START + 1200], [end - 1200, end]]
    await _report(client, told(to=end, parts=parts))
    (item,) = (await _read(client, await _login(client, db_session, "admin")))["items"]
    assert [[datetime.fromisoformat(t).timestamp() for t in part] for part in item["parts"]] == parts


@pytest.mark.anyio
async def test_loggers_cannot_touch_each_others_history(client, db_session):
    await _site(db_session)
    await _site(db_session, "LOG-2")
    await _report(client, told())
    await _report(client, told(result="waiting"), uid="LOG-2")
    rows = (await db_session.execute(select(KlhkDelivery).order_by(KlhkDelivery.site_id))).scalars().all()
    assert [row.state for row in rows] == ["sent", "waiting"]


@pytest.mark.anyio
async def test_an_unreadable_package_is_kept_as_an_event(client, db_session):
    await _site(db_session)
    broken = {**told(), "detail": "bukan json"}
    assert (await _report(client, broken, told()))["accepted"] == 2
    (event,) = (await db_session.execute(select(LoggerEvent))).scalars()
    assert (event.type, event.detail) == ("unknown", "bukan json")
    assert len((await db_session.execute(select(KlhkDelivery))).scalars().all()) == 1


@pytest.mark.parametrize("change", [
    {"result": "lost"}, {"from": "x"}, {"from": 5}, {"from": None}, {"from": True}, {"rows": None}, {"to": START - 1},
    {"parts": [[START]]}, {"parts": [[START - 60, START]]}, {"parts": 3}, {"to": 10 ** 20},
])
def test_what_cannot_be_a_package(change):
    event = told()
    assert parse(event) is not None
    assert parse({**event, "detail": json.dumps({**json.loads(event["detail"]), **change})}) is None


def test_details_that_are_not_an_object():
    for detail in (None, "", "[]", "3", '"x"', "null"):
        assert parse({**told(), "detail": detail}) is None


def test_long_answers_are_cut_to_the_column():
    package = parse(told(result="waiting", reason="r" * 99, info="i" * 999))
    assert (len(package["reason"]), len(package["info"])) == (32, 255)


@pytest.mark.anyio
async def test_the_window_the_order_and_the_first_day(client, db_session):
    await _site(db_session)
    old = START - 40 * 86400
    await _report(client, told(old), told(START), told(START + 3600))
    headers = await _login(client, db_session, "admin")
    answer = await _read(client, headers)
    assert [datetime.fromisoformat(i["from"]).timestamp() for i in answer["items"]] == [START + 3600, START]
    assert datetime.fromisoformat(answer["since"]).timestamp() == old
    assert len((await _read(client, headers, days=60))["items"]) == 3
    for days in (0, 93):
        assert (await client.get(f"/logger/klhk?site_uid=LOG-1&days={days}", headers=headers)).status_code == 422


@pytest.mark.anyio
async def test_says_whether_the_logger_sends_to_klhk(client, db_session):
    await _site(db_session)
    headers = await _login(client, db_session, "admin")
    assert await _read(client, headers) == {"enabled": None, "since": None, "items": []}
    for status, expected in (({}, None), ({"klhk_enabled": True}, True), ({"klhk_enabled": False}, False)):
        token = jwt.encode({"uid": "LOG-1", "status": status}, "s3cret-LOG-1", algorithm="HS256")
        assert (await client.post("/logger/heartbeat", json={"token": token})).status_code == 200
        assert (await _read(client, headers))["enabled"] is expected
    assert (await db_session.execute(select(LoggerStatus))).scalars().one().klhk_enabled is False


@pytest.mark.anyio
async def test_only_for_assigned_sites_and_the_raw_answer_only_for_admins(client, db_session):
    site = await _site(db_session)
    await _site(db_session, "LOG-2")
    await _report(client, told(result="waiting", reason="refused", info="HTTP 400 | uid"))
    viewer = await _login(client, db_session, "viewer", site)
    assert "info" not in (await _read(client, viewer))["items"][0]
    assert (await _read(client, await _login(client, db_session, "admin")))["items"][0]["info"] == "HTTP 400 | uid"
    assert (await client.get("/logger/klhk?site_uid=LOG-2", headers=viewer)).status_code == 404
    assert (await client.get("/logger/klhk?site_uid=TIDAK-ADA", headers=viewer)).status_code == 404
    assert (await client.get("/logger/klhk?site_uid=LOG-1")).status_code == 401
