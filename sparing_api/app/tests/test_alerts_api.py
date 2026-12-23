from datetime import datetime, timezone

import pytest

from app.core.security import hash_password
from app.models.models import User, Site, Alert


async def _auth_headers(client, db, email="op@example.com"):
    db.add(User(name="Operator Satu", email=email,
                password_hash=hash_password("Secret123"), role="operator", is_active=True))
    await db.commit()
    res = await client.post("/auth/login", json={"email": email, "password": "Secret123"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _viewer_headers(client, db, email="viewer@example.com"):
    db.add(User(name="Pengawas", email=email,
                password_hash=hash_password("Secret123"), role="viewer", is_active=True))
    await db.commit()
    res = await client.post("/auth/login", json={"email": email, "password": "Secret123"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _make_alert(db, site_uid="TST-1", **overrides):
    site = Site(uid=site_uid, name="Test", company_name="C", is_active=True)
    db.add(site)
    await db.commit()
    await db.refresh(site)
    fields = dict(site_id=site.id, field="tss", value=250.0, threshold_type="danger",
                  status="active", triggered_at=datetime.now(timezone.utc),
                  category="compliance")
    fields.update(overrides)
    alert = Alert(**fields)
    db.add(alert)
    await db.commit()
    await db.refresh(alert)
    return alert


@pytest.mark.anyio
async def test_resolve_without_note_400(client, db_session):
    headers = await _auth_headers(client, db_session)
    alert = await _make_alert(db_session)
    res = await client.patch(f"/alerts/{alert.id}/resolve", json={}, headers=headers)
    assert res.status_code == 400
    res2 = await client.patch(f"/alerts/{alert.id}/resolve", json={"note": "   "}, headers=headers)
    assert res2.status_code == 400


@pytest.mark.anyio
async def test_resolve_with_note_stores_fields(client, db_session):
    headers = await _auth_headers(client, db_session)
    alert = await _make_alert(db_session)
    res = await client.patch(f"/alerts/{alert.id}/resolve",
                             json={"note": "Sensor dibersihkan, nilai normal"}, headers=headers)
    assert res.status_code == 200
    await db_session.refresh(alert)
    assert alert.status == "resolved"
    assert alert.followup_note == "Sensor dibersihkan, nilai normal"
    assert alert.resolved_at is not None
    assert alert.followup_by_user_id is not None


@pytest.mark.anyio
async def test_followup_sets_acknowledged_note_optional(client, db_session):
    headers = await _auth_headers(client, db_session)
    alert = await _make_alert(db_session)
    res = await client.patch(f"/alerts/{alert.id}/followup", json={}, headers=headers)
    assert res.status_code == 200
    await db_session.refresh(alert)
    assert alert.status == "acknowledged"
    assert alert.followup_at is not None
    assert alert.followup_by_user_id is not None
    # then resolving still demands a note
    res2 = await client.patch(f"/alerts/{alert.id}/resolve", json={}, headers=headers)
    assert res2.status_code == 400


@pytest.mark.anyio
async def test_alert_out_includes_followup_fields(client, db_session):
    headers = await _auth_headers(client, db_session)
    alert = await _make_alert(db_session)
    await client.patch(f"/alerts/{alert.id}/followup",
                       json={"note": "Cek panel listrik"}, headers=headers)
    res = await client.get("/alerts", params={"status": "acknowledged"}, headers=headers)
    assert res.status_code == 200
    item = res.json()[0]
    assert item["followup_note"] == "Cek panel listrik"
    assert item["followup_by_name"] == "Operator Satu"
    assert item["followup_at"] is not None


@pytest.mark.anyio
async def test_alerts_bare_list_without_page_param(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _make_alert(db_session)
    res = await client.get("/alerts", headers=headers)
    assert res.status_code == 200
    assert isinstance(res.json(), list)  # AlertDropdown compatibility


@pytest.mark.anyio
async def test_alerts_paginated_wrapper_with_page_param(client, db_session):
    headers = await _auth_headers(client, db_session)
    for i in range(3):
        await _make_alert(db_session, site_uid=f"TST-{i}")
    res = await client.get("/alerts", params={"page": 1, "per_page": 2}, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 3
    assert body["page"] == 1
    assert len(body["items"]) == 2


@pytest.mark.anyio
async def test_alerts_filters(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _make_alert(db_session, site_uid="TST-A")  # compliance/danger
    await _make_alert(db_session, site_uid="TST-B",
                      category="data_quality", anomaly_type="flatline",
                      threshold_type="warning")
    r1 = await client.get("/alerts", params={"category": "data_quality"}, headers=headers)
    assert len(r1.json()) == 1 and r1.json()[0]["category"] == "data_quality"
    r2 = await client.get("/alerts", params={"threshold_type": "danger"}, headers=headers)
    assert len(r2.json()) == 1 and r2.json()[0]["threshold_type"] == "danger"
    r3 = await client.get("/alerts", params={"status": "all"}, headers=headers)
    assert len(r3.json()) == 2


@pytest.mark.anyio
async def test_viewer_cannot_resolve_alert_403(client, db_session):
    # Viewers are read-only per the access matrix: they must not close/mutate alerts.
    alert = await _make_alert(db_session)
    headers = await _viewer_headers(client, db_session)
    res = await client.patch(f"/alerts/{alert.id}/resolve",
                             json={"note": "coba tutup"}, headers=headers)
    assert res.status_code == 403
    await db_session.refresh(alert)
    assert alert.status == "active"  # unchanged


@pytest.mark.anyio
async def test_viewer_cannot_followup_or_acknowledge_403(client, db_session):
    alert = await _make_alert(db_session)
    headers = await _viewer_headers(client, db_session)
    r1 = await client.patch(f"/alerts/{alert.id}/followup", json={}, headers=headers)
    r2 = await client.patch(f"/alerts/{alert.id}/acknowledge", headers=headers)
    assert r1.status_code == 403
    assert r2.status_code == 403


@pytest.mark.anyio
async def test_alert_count_scoped_by_site_uid(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _make_alert(db_session, site_uid="AC-A")
    b = await _make_alert(db_session, site_uid="AC-B")
    # a second active alert on the SAME site B (unique site uid, two alerts)
    db_session.add(Alert(site_id=b.site_id, field="ph", value=5.0, threshold_type="danger",
                         status="active", triggered_at=datetime.now(timezone.utc),
                         category="compliance"))
    await db_session.commit()
    total = await client.get("/alerts/count", params={"status": "active"}, headers=headers)
    assert total.json()["count"] == 3
    scoped = await client.get("/alerts/count", params={"status": "active", "site_uid": "AC-B"}, headers=headers)
    assert scoped.json()["count"] == 2


# ── Alarm page (2026-12): kinds, order, counts, one alarm, closed stays closed ──

async def _site_with_alerts(db, uid, alerts, timezone_name="Asia/Jakarta"):
    site = Site(uid=uid, name=f"Site {uid}", company_name="C", is_active=True, timezone=timezone_name)
    db.add(site)
    await db.commit()
    await db.refresh(site)
    base = dict(field="tss", value=250.0, threshold_type="danger", status="active", category="compliance",
                triggered_at=datetime(2026, 12, 20, 1, 0, tzinfo=timezone.utc))
    rows = [Alert(site_id=site.id, **{**base, **a}) for a in alerts]
    db.add_all(rows)
    await db.commit()
    for row in rows:
        await db.refresh(row)
    return site, rows


@pytest.mark.anyio
async def test_kind_puts_offline_sites_with_loggers_not_with_limits(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _site_with_alerts(db_session, "K-1", [
        {"field": "tss"},
        {"field": "device_offline", "value": 0.0},           # stored with category "compliance"
        {"field": "logger_down", "category": "logger"},
        {"field": "ph", "category": "data_quality", "anomaly_type": "flatline"},
    ])

    async def fields(kind):
        res = await client.get("/alerts", params={"kind": kind, "page": 1}, headers=headers)
        assert res.status_code == 200
        return sorted(a["field"] for a in res.json()["items"])

    assert await fields("compliance") == ["tss"]
    assert await fields("device") == ["device_offline", "logger_down"]
    assert await fields("data_quality") == ["ph"]
    assert (await client.get("/alerts", params={"kind": "nope"}, headers=headers)).status_code == 422


@pytest.mark.anyio
async def test_sort_severity_lists_danger_first_then_newest(client, db_session):
    headers = await _auth_headers(client, db_session)
    day = lambda d: datetime(2026, 12, d, tzinfo=timezone.utc)
    _, rows = await _site_with_alerts(db_session, "S-1", [
        {"threshold_type": "warning", "triggered_at": day(20)},
        {"threshold_type": "danger", "triggered_at": day(10)},
        {"threshold_type": "danger", "triggered_at": day(15)},
    ])
    ids = [r.id for r in rows]
    by_severity = await client.get("/alerts", params={"page": 1, "sort": "severity"}, headers=headers)
    assert [a["id"] for a in by_severity.json()["items"]] == [ids[2], ids[1], ids[0]]
    default = await client.get("/alerts", params={"page": 1}, headers=headers)
    assert [a["id"] for a in default.json()["items"]] == [ids[0], ids[2], ids[1]]


@pytest.mark.anyio
async def test_page_counts_every_status_under_the_same_filters(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _site_with_alerts(db_session, "C-1", [
        {}, {}, {"status": "acknowledged"}, {"status": "resolved"},
        {"category": "logger", "field": "logger_down"},
    ])
    await _site_with_alerts(db_session, "C-2", [{}])
    body = (await client.get("/alerts", params={"page": 1, "site_uid": "C-1", "kind": "compliance"}, headers=headers)).json()
    assert body["total"] == 2                                 # the chosen status only
    assert body["counts"] == {"active": 2, "acknowledged": 1, "resolved": 1}
    everything = (await client.get("/alerts", params={"page": 1, "status": "all"}, headers=headers)).json()
    assert everything["total"] == 6
    assert everything["counts"] == {"active": 4, "acknowledged": 1, "resolved": 1}


@pytest.mark.anyio
async def test_unknown_site_lists_nothing_instead_of_everything(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _site_with_alerts(db_session, "U-1", [{}])
    assert (await client.get("/alerts", params={"site_uid": "NOPE"}, headers=headers)).json() == []
    body = (await client.get("/alerts", params={"site_uid": "NOPE", "page": 1}, headers=headers)).json()
    assert body["total"] == 0 and body["counts"] == {"active": 0, "acknowledged": 0, "resolved": 0}


@pytest.mark.anyio
async def test_one_alert_by_id_names_its_site_and_zone(client, db_session):
    headers = await _auth_headers(client, db_session)
    _, [alert] = await _site_with_alerts(db_session, "O-1", [{}], timezone_name="Asia/Makassar")
    body = (await client.get(f"/alerts/{alert.id}", headers=headers)).json()
    assert (body["id"], body["site_uid"], body["site_timezone"]) == (alert.id, "O-1", "Asia/Makassar")
    listed = (await client.get("/alerts", headers=headers)).json()[0]
    assert listed["site_timezone"] == "Asia/Makassar"
    assert (await client.get("/alerts/999999", headers=headers)).status_code == 404


@pytest.mark.anyio
async def test_viewer_reads_only_alerts_of_own_sites(client, db_session):
    from app.models.models import ViewerSite
    mine, [own] = await _site_with_alerts(db_session, "V-1", [{}])
    _, [other] = await _site_with_alerts(db_session, "V-2", [{}])
    viewer = User(name="Pengawas", email="v2@example.com", password_hash=hash_password("Secret123"),
                  role="viewer", is_active=True)
    db_session.add(viewer)
    await db_session.commit()
    await db_session.refresh(viewer)
    db_session.add(ViewerSite(user_id=viewer.id, site_id=mine.id))
    await db_session.commit()
    res = await client.post("/auth/login", json={"email": "v2@example.com", "password": "Secret123"})
    headers = {"Authorization": f"Bearer {res.json()['access_token']}"}
    assert (await client.get(f"/alerts/{own.id}", headers=headers)).status_code == 200
    assert (await client.get(f"/alerts/{other.id}", headers=headers)).status_code == 404
    body = (await client.get("/alerts", params={"page": 1, "status": "all"}, headers=headers)).json()
    assert [a["id"] for a in body["items"]] == [own.id]
    assert body["counts"] == {"active": 1, "acknowledged": 0, "resolved": 0}


@pytest.mark.anyio
async def test_a_resolved_alert_cannot_be_reopened_or_rewritten(client, db_session):
    # It resolved on its own while the operator's page still showed it as active.
    headers = await _auth_headers(client, db_session)
    ended = datetime(2026, 12, 20, 2, 0, tzinfo=timezone.utc)
    _, [alert] = await _site_with_alerts(db_session, "R-1", [
        {"status": "resolved", "resolved_at": ended, "followup_note": "Pulih otomatis — nilai kembali normal"}])
    for path, body in (("followup", {"note": "cek"}), ("resolve", {"note": "cek"}), ("acknowledge", None)):
        res = await client.patch(f"/alerts/{alert.id}/{path}", json=body, headers=headers)
        assert res.status_code == 409, path
        assert res.json()["detail"] == "Alarm ini sudah selesai."
    await db_session.refresh(alert)
    assert alert.status == "resolved"
    assert alert.followup_note == "Pulih otomatis — nilai kembali normal"
    assert alert.followup_by_user_id is None
