from datetime import datetime, timezone, timedelta

import pytest

from app.core.security import hash_password
from app.models.models import AlertRule, User, Site, SensorData


async def _auth_headers(client, db, email="op@example.com"):
    db.add(User(name="Op", email=email, password_hash=hash_password("Secret123"),
                role="operator", is_active=True))
    await db.commit()
    res = await client.post("/auth/login", json={"email": email, "password": "Secret123"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def _make_site(db, uid="TST-1", **extra):
    site = Site(uid=uid, name="Test", company_name="C", is_active=True, **extra)
    db.add(site)
    await db.commit()
    await db.refresh(site)
    return site


def _row(site_id, ts, **vals):
    return SensorData(site_id=site_id, ts=ts,
                      created_at=datetime.now(timezone.utc), **vals)


@pytest.mark.anyio
async def test_data_returns_quality_flag(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _make_site(db_session)
    t0 = datetime(2026, 7, 1, 10, 0, tzinfo=timezone.utc)
    db_session.add(_row(site.id, t0, ph=7.0))
    db_session.add(_row(site.id, t0 + timedelta(minutes=2), ph=13.5, quality_flag="anomaly"))
    await db_session.commit()

    res = await client.get("/data", params={"site_uid": "TST-1", "order": "asc"},
                           headers=headers)
    assert res.status_code == 200
    items = res.json()["items"]
    assert len(items) == 2
    assert items[0]["quality_flag"] is None
    assert items[1]["quality_flag"] == "anomaly"


@pytest.mark.anyio
async def test_hourly_aggregation_excludes_anomaly(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _make_site(db_session, uid="TST-AGG")
    base = datetime(2026, 7, 1, 10, 0, tzinfo=timezone.utc)
    db_session.add(_row(site.id, base, tss=10.0))
    db_session.add(_row(site.id, base + timedelta(minutes=10), tss=20.0))
    db_session.add(_row(site.id, base + timedelta(minutes=20), tss=900.0, quality_flag="anomaly"))
    db_session.add(_row(site.id, base + timedelta(hours=1, minutes=5), tss=30.0))
    await db_session.commit()

    res = await client.get("/data", params={
        "site_uid": "TST-AGG", "interval": "hourly", "order": "asc",
        "date_from": "2026-07-01T00:00:00Z", "fields": "tss",
    }, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 2                       # two hourly buckets
    assert body["items"][0]["tss"] == 15.0          # (10+20)/2, anomaly excluded
    assert body["items"][0]["count"] == 2
    assert body["items"][1]["tss"] == 30.0


@pytest.mark.anyio
async def test_daily_aggregation_single_bucket(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _make_site(db_session, uid="TST-DAY")
    base = datetime(2026, 7, 1, 8, 0, tzinfo=timezone.utc)
    for i, v in enumerate((6.0, 7.0, 8.0)):
        db_session.add(_row(site.id, base + timedelta(hours=i), ph=v))
    await db_session.commit()

    res = await client.get("/data", params={
        "site_uid": "TST-DAY", "interval": "daily", "order": "asc",
        "date_from": "2026-07-01T00:00:00Z", "fields": "ph",
    }, headers=headers)
    body = res.json()
    assert body["total"] == 1
    assert body["items"][0]["ph"] == 7.0
    assert body["items"][0]["count"] == 3


@pytest.mark.anyio
async def test_aggregation_requires_date_from(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _make_site(db_session, uid="TST-G")
    res = await client.get("/data", params={"site_uid": "TST-G", "interval": "hourly"},
                           headers=headers)
    assert res.status_code == 400


@pytest.mark.anyio
async def test_viewer_without_site_uid_is_confined_to_assigned_sites(client, db_session):
    from app.models.models import User, ViewerSite
    # Two sites with data; viewer assigned only to the first.
    site_a = await _make_site(db_session, uid="VS-A")
    site_b = await _make_site(db_session, uid="VS-B")
    t0 = datetime(2026, 7, 1, 10, 0, tzinfo=timezone.utc)
    db_session.add(_row(site_a.id, t0, ph=7.0))
    db_session.add(_row(site_b.id, t0, ph=8.0))
    viewer = User(name="Pengawas", email="v@example.com",
                  password_hash=hash_password("Secret123"), role="viewer", is_active=True)
    db_session.add(viewer)
    await db_session.commit()
    await db_session.refresh(viewer)
    db_session.add(ViewerSite(user_id=viewer.id, site_id=site_a.id))
    await db_session.commit()
    login = await client.post("/auth/login", json={"email": "v@example.com", "password": "Secret123"})
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    # No site_uid given → must NOT leak site B's data.
    res = await client.get("/data", headers=headers)
    assert res.status_code == 200
    site_ids = {item["site_id"] for item in res.json()["items"]}
    assert site_ids == {site_a.id}


@pytest.mark.anyio
async def test_last_record_carries_per_field_quality(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _make_site(db_session, uid="LQ-1")
    db_session.add(_row(site.id, datetime(2026, 7, 1, 10, 0, tzinfo=timezone.utc), tss=250.0, cod=0.0,
                        quality_flag="anomaly", quality_fields=",cod,"))
    await db_session.commit()

    res = await client.get("/data/last", params={"site_uid": "LQ-1"}, headers=headers)

    assert res.status_code == 200
    body = res.json()
    assert body["quality_flag"] == "anomaly"
    assert body["quality_fields"] == ",cod,"


# ── Riwayat Data: local days, slices and the period summary ──────────

T0 = datetime(2026, 7, 1, 3, 0, tzinfo=timezone.utc)  # 11:00 WITA


async def _history_site(db):
    """One site with limits and one row of every kind the page tells apart."""
    site = await _make_site(db, uid="HIS-1", timezone="Asia/Makassar")
    db.add_all([
        AlertRule(site_id=site.id, field="tss", danger_max=200, is_active=True),
        AlertRule(site_id=site.id, field="ph", danger_min=6, danger_max=9, is_active=True),
        AlertRule(site_id=site.id, field="debit", danger_max=1, is_active=False),  # switched off: no limit
        _row(site.id, T0, ph=7.0, tss=100.0, debit=5.0, cod=0.0),
        _row(site.id, T0 + timedelta(minutes=2), ph=7.0, tss=250.0, debit=5.0, cod=0.0),        # over the limit
        _row(site.id, T0 + timedelta(minutes=4), ph=5.5, tss=100.0, debit=5.0, cod=0.0,         # below pH's limit;
             quality_flag="anomaly", quality_fields=",cod,"),                                   # only COD is doubtful
        _row(site.id, T0 + timedelta(minutes=6), ph=7.0, tss=900.0, debit=5.0, cod=0.0,         # doubtful value:
             quality_flag="sensor_error", quality_fields=",tss,"),                              # not judged
        _row(site.id, T0 + timedelta(minutes=8), ph=2.0, tss=900.0, quality_flag="anomaly"),    # old whole-row flag
        _row(site.id, T0 + timedelta(minutes=10), op_status=-2),                                # calibration
    ])
    await db.commit()
    return site


def _minutes(body):
    return [datetime.fromisoformat(item["ts"]).minute for item in body["items"]]


@pytest.mark.anyio
async def test_rows_say_which_fields_are_doubtful(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _history_site(db_session)
    res = await client.get("/data", params={"site_uid": "HIS-1", "order": "asc", "fields": "ph"}, headers=headers)
    assert [item["quality_fields"] for item in res.json()["items"]] == [None, None, ",cod,", ",tss,", None, None]


@pytest.mark.anyio
async def test_only_keeps_one_kind_of_row(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _history_site(db_session)

    async def ask(only):
        res = await client.get("/data", params={"site_uid": "HIS-1", "order": "asc", "only": only}, headers=headers)
        assert res.status_code == 200
        body = res.json()
        assert body["total"] == len(body["items"])
        return _minutes(body)

    # Judged by the site's own active limits, never on a doubtful value.
    assert await ask("breach") == [2, 4]
    assert await ask("flagged") == [4, 6, 8]
    assert await ask("status") == [10]


@pytest.mark.anyio
async def test_summary_counts_the_period_whatever_is_shown(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _history_site(db_session)
    res = await client.get("/data", params={
        "site_uid": "HIS-1", "only": "status", "summary": "1", "per_page": 1,
        "date_from": "2026-07-01T00:00:00Z", "date_to": "2026-07-02T00:00:00Z",
    }, headers=headers)
    body = res.json()
    assert body["total"] == 1
    assert body["summary"]["counts"] == {"all": 6, "breach": 2, "flagged": 3, "status": 1}
    # What the site sends at all, and what is stuck at zero (an unfitted sensor).
    assert body["summary"]["fields"] == {
        "ph": {"rows": 5, "zeros": 0}, "tss": {"rows": 5, "zeros": 0},
        "debit": {"rows": 4, "zeros": 0}, "cod": {"rows": 4, "zeros": 4},
    }
    # An empty period is zeros, not nulls.
    empty = await client.get("/data", params={
        "site_uid": "HIS-1", "summary": "1", "date_from": "2026-08-01T00:00:00Z"}, headers=headers)
    assert empty.json()["summary"] == {"counts": {"all": 0, "breach": 0, "flagged": 0, "status": 0}, "fields": {}}
    # Not asked for: not computed.
    assert "summary" not in (await client.get("/data", params={"site_uid": "HIS-1"}, headers=headers)).json()


@pytest.mark.anyio
async def test_averages_can_be_filtered_and_counted(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _history_site(db_session)
    db_session.add(_row(site.id, T0 + timedelta(hours=2), tss=300.0))
    await db_session.commit()
    ask = {"site_uid": "HIS-1", "interval": "hourly", "date_from": "2026-07-01T00:00:00Z", "order": "asc", "summary": "1"}

    body = (await client.get("/data", params=ask, headers=headers)).json()
    assert [(item["ts"], item["tss"], item["count"]) for item in body["items"]] == [
        ("2026-07-01T03:00:00", 150.0, 4),  # (100 + 250 + 100) / 3: the doubtful 900 is left out
        ("2026-07-01T05:00:00", 300.0, 1),
    ]
    assert body["summary"]["counts"] == {"all": 2, "breach": 1}
    assert body["summary"]["fields"]["cod"] == {"rows": 1, "zeros": 1}

    only = (await client.get("/data", params={**ask, "only": "breach"}, headers=headers)).json()
    assert only["total"] == 1 and only["items"][0]["tss"] == 300.0
    assert only["summary"]["counts"] == {"all": 2, "breach": 1}

    assert (await client.get("/data", params={**ask, "only": "flagged"}, headers=headers)).status_code == 400
    assert (await client.get("/data", params={"site_uid": "HIS-1", "only": "typo"}, headers=headers)).status_code == 400


@pytest.mark.anyio
async def test_a_day_is_the_sites_own_calendar_day(client, db_session):
    headers = await _auth_headers(client, db_session)
    site = await _make_site(db_session, uid="HIS-DAY", timezone="Asia/Makassar")
    db_session.add(_row(site.id, datetime(2026, 7, 1, 15, 30, tzinfo=timezone.utc), ph=6.0))  # 1 Jul 23:30 WITA
    db_session.add(_row(site.id, datetime(2026, 7, 1, 16, 30, tzinfo=timezone.utc), ph=8.0))  # 2 Jul 00:30 WITA
    db_session.add(_row(site.id, datetime(2026, 7, 2, 3, 0, tzinfo=timezone.utc), ph=7.0))    # 2 Jul 11:00 WITA
    await db_session.commit()
    res = await client.get("/data", params={
        "site_uid": "HIS-DAY", "interval": "daily", "order": "asc", "date_from": "2026-06-30T16:00:00Z",
    }, headers=headers)
    # Each day is stamped with its local midnight, in UTC like every other ts.
    assert [(item["ts"], item["ph"]) for item in res.json()["items"]] == [
        ("2026-06-30T16:00:00", 6.0), ("2026-07-01T16:00:00", 7.5)]


@pytest.mark.anyio
async def test_range_with_an_offset_means_that_instant(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _history_site(db_session)
    # 11:02–11:06 WITA is 03:02–03:06 UTC.
    res = await client.get("/data", params={
        "site_uid": "HIS-1", "order": "asc",
        "date_from": "2026-07-01T11:02:00+08:00", "date_to": "2026-07-01T11:06:00+08:00"}, headers=headers)
    assert _minutes(res.json()) == [2, 4]


@pytest.mark.anyio
async def test_slices_need_a_site_and_stay_inside_the_viewers_sites(client, db_session):
    headers = await _auth_headers(client, db_session)
    await _history_site(db_session)
    # Limits belong to a site, so "over the limit" means nothing without one.
    assert (await client.get("/data", params={"only": "breach"}, headers=headers)).status_code == 400

    from app.models.models import ViewerSite
    other = await _make_site(db_session, uid="HIS-2")
    viewer = User(name="Pengawas", email="v3@example.com", password_hash=hash_password("Secret123"),
                  role="viewer", is_active=True)
    db_session.add(viewer)
    await db_session.commit()
    await db_session.refresh(viewer)
    db_session.add(ViewerSite(user_id=viewer.id, site_id=other.id))
    await db_session.commit()
    login = await client.post("/auth/login", json={"email": "v3@example.com", "password": "Secret123"})
    mine = {"Authorization": f"Bearer {login.json()['access_token']}"}
    body = (await client.get("/data", params={"site_uid": "HIS-1", "summary": "1"}, headers=mine)).json()
    assert body["total"] == 0 and body["items"] == [] and "summary" not in body
