"""Received, waiting, late or really missing (app/utils/delivery.py).

Loggers read every 2 minutes and send once an hour. What is still waiting for
the next hourly send is not missing."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models.models import SensorData, Site
from app.utils.delivery import Delivery, load_deliveries

NOW = datetime(2026, 12, 24, 2, 7, tzinfo=timezone.utc)          # 09:07 WIB
MIDNIGHT = datetime(2026, 12, 23, 17, 0, tzinfo=timezone.utc)    # 00:00 WIB
READING = timedelta(minutes=2)


async def _site(db, uid="D-1"):
    site = Site(uid=uid, name=uid, company_name="C", is_active=True)
    db.add(site)
    await db.commit()
    await db.refresh(site)
    return site


async def _readings(db, site, start, end, every=READING, **values):
    ts = start
    while ts <= end:
        db.add(SensorData(site_id=site.id, ts=ts, **{"ph": 7.0, **values}))
        ts += every
    await db.commit()


async def _delivery(db, site, since=MIDNIGHT, now=NOW):
    return (await load_deliveries(db, [site.id], since, now))[site.id]


@pytest.mark.anyio
async def test_readings_waiting_for_the_hourly_send_are_not_missing(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT - timedelta(minutes=30), NOW - timedelta(minutes=47))

    delivery = await _delivery(db_session, site)

    assert delivery == Delivery(received=251, missing=0, waiting=23, late=0)
    assert (delivery.due, delivery.pct) == (251, 100.0)


@pytest.mark.anyio
async def test_a_logger_reading_slightly_slower_than_two_minutes_loses_nothing(db_session):
    """Real loggers take 120.25 s per round: 718 readings a day, not 720."""
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT - timedelta(minutes=3), MIDNIGHT + timedelta(hours=24),
                    every=timedelta(seconds=120.25))

    delivery = await _delivery(db_session, site, now=MIDNIGHT + timedelta(hours=24))

    assert delivery.missing == 0 and delivery.pct == 100.0
    assert delivery.received in (718, 719)


@pytest.mark.anyio
async def test_a_hole_between_readings_is_missing(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT - timedelta(minutes=10), MIDNIGHT + timedelta(hours=1))
    await _readings(db_session, site, MIDNIGHT + timedelta(hours=3), NOW - timedelta(minutes=1))

    delivery = await _delivery(db_session, site)

    assert (delivery.missing, delivery.waiting, delivery.late) == (59, 0, 0)
    assert delivery.pct == round(delivery.received * 100 / (delivery.received + 59), 1)


@pytest.mark.anyio
async def test_a_hole_that_began_before_midnight_counts_from_midnight(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT - timedelta(hours=2), MIDNIGHT - timedelta(hours=1))
    await _readings(db_session, site, MIDNIGHT + timedelta(hours=7), NOW - timedelta(minutes=1))

    assert (await _delivery(db_session, site)).missing == 210   # 00:00 to 07:00


@pytest.mark.anyio
async def test_a_silence_longer_than_one_sending_round_is_late(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT, MIDNIGHT + timedelta(hours=5))

    delivery = await _delivery(db_session, site)

    assert (delivery.received, delivery.missing, delivery.waiting, delivery.late) == (151, 0, 0, 123)
    assert delivery.pct == round(151 * 100 / 274, 1)


@pytest.mark.anyio
async def test_a_silent_site_owes_the_whole_day(db_session):
    site = await _site(db_session)

    delivery = await _delivery(db_session, site)

    assert (delivery.received, delivery.late, delivery.pct) == (0, 274, 0.0)


@pytest.mark.anyio
async def test_nothing_is_due_right_after_midnight(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT - timedelta(hours=2), MIDNIGHT - timedelta(minutes=20))

    delivery = await _delivery(db_session, site, now=MIDNIGHT + timedelta(minutes=10))

    assert (delivery.received, delivery.waiting, delivery.late) == (0, 5, 0)
    assert delivery.pct is None      # not 0%: no reading of today was due yet


@pytest.mark.anyio
async def test_operational_markers_are_not_readings_and_sites_stay_apart(db_session):
    a, b = await _site(db_session, "D-A"), await _site(db_session, "D-B")
    await _readings(db_session, a, NOW - timedelta(minutes=20), NOW - timedelta(minutes=2))
    await _readings(db_session, b, NOW - timedelta(minutes=20), NOW - timedelta(minutes=2), op_status=-2)

    found = await load_deliveries(db_session, [a.id, b.id], NOW - timedelta(minutes=20), NOW)

    assert found[a.id] == Delivery(received=10)
    assert found[b.id] == Delivery(marked=10)
    assert found[a.id] + found[b.id] == Delivery(received=10, marked=10)


@pytest.mark.anyio
async def test_readings_sent_as_calibration_are_not_missing_but_do_not_count_as_received(db_session):
    site = await _site(db_session)
    await _readings(db_session, site, MIDNIGHT, MIDNIGHT + timedelta(minutes=58))
    await _readings(db_session, site, MIDNIGHT + timedelta(hours=1), MIDNIGHT + timedelta(minutes=118),
                    ph=None, op_status=-2)
    await _readings(db_session, site, MIDNIGHT + timedelta(hours=2), NOW - timedelta(minutes=1))

    delivery = await _delivery(db_session, site)

    assert (delivery.received, delivery.missing, delivery.marked) == (244, 0, 30)
    assert (delivery.due, delivery.pct) == (274, 89.1)   # the percentage is as strict as before
