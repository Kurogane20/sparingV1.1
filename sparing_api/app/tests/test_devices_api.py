"""Perangkat: what is installed at a site, and the maintenance recorded for it."""
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from sqlalchemy import select

from app.core.security import hash_password
from app.models.models import MaintenanceLog, SensorData, SensorDevice, Site, User

NOW = datetime.now(timezone.utc).replace(microsecond=0)
DAY = timedelta(days=1)


async def _login(client, db):
    db.add(User(name="Budi", email="admin@example.com", password_hash=hash_password("Secret123"), role="admin", is_active=True))
    await db.commit()
    res = await client.post("/auth/login", json={"email": "admin@example.com", "password": "Secret123"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _logger(db, uid="A", readings=1):
    """A site as the first send leaves it: one logger, made by itself."""
    site = Site(uid=uid, name=uid, company_name="C", is_active=True, device_secret="rahasia")
    db.add(site)
    await db.flush()
    logger = SensorDevice(site_id=site.id, name="DEVICE-001", serial_no="DEVICE-001", model="Auto-provisioned", modbus_addr=1)
    db.add(logger)
    await db.flush()
    db.add_all(SensorData(site_id=site.id, device_id=logger.id, device_uid="DEVICE-001", ts=NOW - timedelta(minutes=2 * i),
                          created_at=NOW, ph=7) for i in range(readings))
    await db.commit()
    return site, logger


async def _sensor(client, headers, **values):
    res = await client.post("/devices", headers=headers, json={"site_uid": "A", "name": "Sensor pH", "field": "ph", **values})
    assert res.status_code == 200, res.text
    return res.json()["id"]


def _done(days_ago, due_in=None, kind="calibration", **values):
    return {"type": kind, "performed_at": (NOW - days_ago * DAY).isoformat(),
            "next_due_at": None if due_in is None else (NOW + due_in * DAY).isoformat(), **values}


@pytest.mark.anyio
async def test_the_list_tells_the_logger_from_the_sensors(client, db_session):
    _, logger = await _logger(db_session)
    headers = await _login(client, db_session)
    sensor = await _sensor(client, headers, model="  Merk X ", serial_no=" ", modbus_addr=2)
    rows = {row["id"]: row for row in (await client.get("/devices", headers=headers)).json()}
    assert (rows[logger.id]["sends_data"], rows[logger.id]["field"], rows[logger.id]["site_uid"]) == (True, None, "A")
    assert {key: rows[sensor][key] for key in ("sends_data", "field", "model", "serial_no", "modbus_addr", "records", "due")} == {
        "sends_data": False, "field": "ph", "model": "Merk X", "serial_no": None, "modbus_addr": 2, "records": 0, "due": []}


@pytest.mark.anyio
async def test_a_device_whose_site_is_gone_does_not_break_the_list(client, db_session):
    _, logger = await _logger(db_session)
    left = SensorDevice(site_id=None, name="DEVICE-001", serial_no="DEVICE-001", is_active=False)
    db_session.add(left)
    await db_session.commit()
    headers = await _login(client, db_session)
    res = await client.get("/devices", headers=headers)
    assert (res.status_code, [row["id"] for row in res.json()]) == (200, [logger.id])
    assert (await client.get(f"/devices/{left.id}", headers=headers)).status_code == 404
    assert (await client.patch(f"/devices/{left.id}", headers=headers, json={"model": "X"})).status_code == 404
    assert (await client.delete(f"/devices/{left.id}", headers=headers)).status_code == 200


@pytest.mark.anyio
async def test_the_newest_record_of_a_kind_sets_the_next_date(client, db_session):
    await _logger(db_session)
    headers = await _login(client, db_session)
    sensor = await _sensor(client, headers)

    async def due():
        row = next(row for row in (await client.get("/devices", headers=headers)).json() if row["id"] == sensor)
        return [(item["type"], (datetime.fromisoformat(item["at"]).replace(tzinfo=timezone.utc) - NOW).days) for item in row["due"]], row

    for body in (_done(100, -10), _done(3, 4, "cleaning"), _done(200, 60)):   # the last one is entered late
        assert (await client.post(f"/devices/{sensor}/maintenance", headers=headers, json=body)).status_code == 200
    found, row = await due()
    assert found == [("calibration", -10), ("cleaning", 4)]      # overdue is not hidden by a later date
    assert row["records"] == 3 and set(row["last_done"]) == {"calibration", "cleaning"}
    # Calibrated early: the older date is off, also when no new one is set.
    await client.post(f"/devices/{sensor}/maintenance", headers=headers, json=_done(0))
    assert (await due())[0] == [("cleaning", 4)]


@pytest.mark.anyio
async def test_a_record_names_its_sensor_and_who_wrote_it(client, db_session):
    _, logger = await _logger(db_session)
    headers = await _login(client, db_session)
    sensor = await _sensor(client, headers)
    res = await client.post(f"/devices/{sensor}/maintenance", headers=headers,
                            json=_done(1, field="tss", before_value=7.4, after_value=7.0, notes="buffer 7,00"))
    assert res.status_code == 200, res.text
    await client.post(f"/devices/{logger.id}/maintenance", headers=headers, json=_done(5, kind="repair"))
    rows = (await client.get("/devices/maintenance?site_uid=A", headers=headers)).json()
    assert [(row["device_name"], row["type"], row["performed_by_name"]) for row in rows] == [
        ("Sensor pH", "calibration", "Budi"), ("DEVICE-001", "repair", "Budi")]
    assert (rows[0]["field"], round(rows[0]["offset"], 3)) == ("ph", -0.4)   # the sensor's own parameter
    assert (await client.get("/devices/maintenance?site_uid=X", headers=headers)).status_code == 404


@pytest.mark.anyio
async def test_a_record_is_of_the_past_and_the_next_date_comes_after(client, db_session):
    _, logger = await _logger(db_session)
    headers = await _login(client, db_session)
    # Seven hours ahead of UTC: stored as the same moment.
    local = (NOW - DAY).astimezone(timezone(timedelta(hours=7)))
    for body, status in ((_done(-3), 422), (_done(3, -5), 422), (_done(1, kind="party"), 422),
                         ({"type": "note", "performed_at": local.isoformat()}, 200)):
        assert (await client.post(f"/devices/{logger.id}/maintenance", headers=headers, json=body)).status_code == status, body
    stored = (await db_session.execute(select(MaintenanceLog.performed_at))).scalar_one()
    assert stored.replace(tzinfo=timezone.utc) == NOW - DAY


@pytest.mark.anyio
async def test_one_sensor_per_parameter_until_it_is_replaced(client, db_session):
    await _logger(db_session)
    headers = await _login(client, db_session)
    old = await _sensor(client, headers)
    again = {"site_uid": "A", "name": "Sensor pH", "field": "ph"}
    assert (await client.post("/devices", headers=headers, json=again)).status_code == 409
    assert (await client.patch(f"/devices/{old}", headers=headers, json={"is_active": False})).status_code == 200
    assert (await client.post("/devices", headers=headers, json=again)).status_code == 200
    assert (await client.patch(f"/devices/{old}", headers=headers, json={"is_active": True})).status_code == 409
    for body in ({"field": "xx"}, {"modbus_addr": 0}, {"modbus_addr": 248}, {"name": "  "}):
        assert (await client.post("/devices", headers=headers, json={**again, "field": "tss", **body})).status_code == 422, body


@pytest.mark.anyio
async def test_the_id_a_logger_sends_under_cannot_change(client, db_session):
    """With another id its next send would start a second logger."""
    _, logger = await _logger(db_session)
    headers = await _login(client, db_session)
    change = lambda body: client.patch(f"/devices/{logger.id}", headers=headers, json=body)
    assert (await change({"serial_no": "RPI-77"})).status_code == 409
    assert (await change({"serial_no": None, "name": "Logger"})).status_code == 409
    assert (await change({"name": "Logger IPAL", "model": "Raspberry Pi 4"})).status_code == 200
    assert (await client.post("/devices", headers=headers, json={"site_uid": "A", "name": "DEVICE-001"})).status_code == 409
    assert (await client.post("/devices", headers=headers, json={"site_uid": "A", "name": "Panel surya"})).status_code == 200


@pytest.mark.anyio
async def test_only_an_unused_entry_is_deleted(client, db_session):
    _, logger = await _logger(db_session)
    headers = await _login(client, db_session)
    wrong, used = await _sensor(client, headers), await _sensor(client, headers, field="tss", name="Sensor TSS")
    log = (await client.post(f"/devices/{used}/maintenance", headers=headers, json=_done(1))).json()["id"]
    delete = lambda path: client.delete(f"/devices/{path}", headers=headers)
    assert (await delete(logger.id)).json()["detail"] == "Device has readings"
    assert (await delete(used)).json()["detail"] == "Device has maintenance records"
    assert (await delete(wrong)).status_code == 200
    assert (await delete(f"{used}/maintenance/{log}")).status_code == 200
    assert (await delete(used)).status_code == 200
    assert [row["id"] for row in (await client.get("/devices", headers=headers)).json()] == [logger.id]


@pytest.mark.anyio
async def test_a_twin_logger_or_a_sensor_with_its_name_does_not_stop_the_data(client, db_session):
    """Two loggers of one name used to answer every send with an error."""
    site, logger = await _logger(db_session)
    db_session.add_all([SensorDevice(site_id=site.id, name="DEVICE-001", serial_no="DEVICE-001"),
                        SensorDevice(site_id=site.id, name="DEVICE-001", field="ph")])
    await db_session.commit()
    ts = int((NOW + timedelta(minutes=5)).timestamp())
    token = jwt.encode({"uid": "A", "device_id": "DEVICE-001", "data": [{"datetime": ts, "pH": 7.1}]}, "rahasia", algorithm="HS256")
    res = await client.post("/api/post-data", json={"token": token})
    assert res.status_code == 200, res.text
    newest = (await db_session.execute(select(SensorData.device_id).order_by(SensorData.ts.desc()).limit(1))).scalar_one()
    assert newest == logger.id
