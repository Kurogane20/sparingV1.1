import pytest
from sqlalchemy import select

from app.models.models import Alert, SensorHealth, Site
from app.utils.anomaly_engine import (
    AnomalyResult,
    IN_SCOPE_FIELDS,
    PLAUSIBLE_RANGES,
    _maybe_create_alert,
    _upsert_health,
    check_implausible,
)
from app.utils.time import as_utc


def test_in_scope_fields_exact():
    assert IN_SCOPE_FIELDS == ["ph", "tss", "cod", "nh3n", "temp", "debit"]
    assert "voltage" not in PLAUSIBLE_RANGES
    assert "current" not in PLAUSIBLE_RANGES


def test_implausible_ph_above_range():
    r = check_implausible("ph", 13.9)
    assert isinstance(r, AnomalyResult)
    assert r.anomaly_type == "implausible"
    assert r.severity == "danger"


def test_implausible_ph_in_range_is_none():
    assert check_implausible("ph", 7.5) is None


def test_implausible_tss_below_zero():
    r = check_implausible("tss", -3.0)
    assert r is not None and r.anomaly_type == "implausible"


def test_implausible_boundary_inclusive():
    # exactly on the boundary is NOT implausible
    assert check_implausible("ph", 2.0) is None
    assert check_implausible("ph", 12.0) is None


def test_implausible_unknown_field_is_none():
    assert check_implausible("voltage", 9999.0) is None


def test_implausible_none_value_is_none():
    assert check_implausible("ph", None) is None


from datetime import datetime, timedelta, timezone
from app.utils.anomaly_engine import check_flatline


def _series(start, minutes_step, values):
    return [(start + timedelta(minutes=i * minutes_step), v) for i, v in enumerate(values)]


def test_flatline_stuck_value_over_window():
    start = datetime(2026, 6, 1, 0, 0, 0)
    # 9 identical readings, 2 min apart => spans 16 min (>= 15 min)
    samples = _series(start, 2, [7.2] * 9)
    r = check_flatline(samples, "tss")
    assert r is not None and r.anomaly_type == "flatline" and r.severity == "warning"


def test_flatline_varying_values_not_flagged():
    start = datetime(2026, 6, 1, 0, 0, 0)
    samples = _series(start, 2, [7.2, 7.3, 7.2, 7.4, 7.1, 7.2, 7.3, 7.2, 7.5])
    assert check_flatline(samples, "ph") is None


def test_flatline_window_too_short_not_flagged():
    start = datetime(2026, 6, 1, 0, 0, 0)
    samples = _series(start, 2, [7.2, 7.2, 7.2])  # spans only 4 min
    assert check_flatline(samples, "ph") is None


def test_flatline_too_few_samples_not_flagged():
    start = datetime(2026, 6, 1, 0, 0, 0)
    assert check_flatline(_series(start, 2, [7.2]), "ph") is None
    assert check_flatline([], "ph") is None


from app.utils.anomaly_engine import check_spike, _mad


def test_mad_basic():
    # median=3, abs devs=[2,1,0,1,2] median=1
    assert _mad([1, 2, 3, 4, 5]) == 1


def test_spike_obvious_outlier_flagged():
    history = [7.0, 7.1, 6.9, 7.0, 7.2, 6.8, 7.1, 7.0, 6.9, 7.1]
    r = check_spike(12.0, history, "ph")
    assert r is not None and r.anomaly_type == "spike" and r.severity == "warning"


def test_spike_normal_value_not_flagged():
    history = [7.0, 7.1, 6.9, 7.0, 7.2, 6.8, 7.1, 7.0, 6.9, 7.1]
    assert check_spike(7.05, history, "ph") is None


def test_spike_insufficient_history_not_flagged():
    assert check_spike(99.0, [7.0, 7.1, 6.9], "ph") is None


def test_spike_small_delta_below_min_abs_not_flagged():
    # flat history (mad=0); tiny delta below per-field min abs delta -> not flagged
    history = [7.0] * 12
    assert check_spike(7.2, history, "ph") is None  # ph min abs delta = 1.0


def test_spike_flat_history_large_delta_flagged():
    history = [7.0] * 12
    r = check_spike(10.0, history, "ph")  # delta 3.0 > min abs 1.0
    assert r is not None and r.anomaly_type == "spike"


from app.utils.anomaly_engine import check_drift


def test_drift_sustained_shift_flagged():
    baseline = [100.0] * 50
    recent = [140.0] * 20   # +40% shift, > 25%
    r = check_drift(recent, baseline, "cod")
    assert r is not None and r.anomaly_type == "drift" and r.severity == "warning"


def test_drift_stable_not_flagged():
    baseline = [100.0] * 50
    recent = [103.0] * 20   # +3%
    assert check_drift(recent, baseline, "cod") is None


def test_drift_empty_windows_not_flagged():
    assert check_drift([], [100.0], "cod") is None
    assert check_drift([100.0], [], "cod") is None


def test_drift_tiny_baseline_floor_prevents_false_positive():
    # baseline near zero would explode pct; floor keeps it sane
    baseline = [0.1] * 50
    recent = [0.3] * 20
    assert check_drift(recent, baseline, "cod") is None  # cod floor = 10.0


from datetime import timezone as _tz
from app.utils.anomaly_engine import _as_utc


def test_as_utc_naive_treated_as_utc():
    naive = datetime(2026, 6, 1, 12, 0, 0)
    aware = _as_utc(naive)
    assert aware.tzinfo == _tz.utc
    # must be comparable with an aware datetime without raising
    assert aware < datetime.now(_tz.utc)


def test_as_utc_already_aware_stays_utc():
    aware = datetime(2026, 6, 1, 12, 0, 0, tzinfo=_tz.utc)
    result = _as_utc(aware)
    assert result == aware and result.tzinfo == _tz.utc


from app.utils.anomaly_engine import scan_batch


def _stable(n):
    """Alternating small noise around 7.0 — a realistic stable pH series."""
    base = [7.0, 7.1, 6.9, 7.05, 6.95]
    return [base[i % len(base)] for i in range(n)]


def test_scan_batch_flags_spike_inside_batch():
    start = datetime(2026, 6, 1, 0, 0, 0)
    # 15 old stable readings + a 5-reading burst whose 2nd value spikes
    values = _stable(15) + [7.0, 12.0, 7.1, 7.0, 6.9]
    samples = _series(start, 2, values)
    new_since = samples[15][0]  # burst starts at index 15
    hits = scan_batch(samples, new_since, "ph")
    assert len(hits) == 1
    ts, value, result = hits[0]
    assert value == 12.0
    assert result.anomaly_type == "spike"


def test_scan_batch_implausible_wins_over_spike():
    start = datetime(2026, 6, 1, 0, 0, 0)
    values = _stable(15) + [7.0, 13.5, 7.1]  # 13.5 > plausible max 12
    samples = _series(start, 2, values)
    hits = scan_batch(samples, samples[15][0], "ph")
    assert len(hits) == 1
    assert hits[0][2].anomaly_type == "implausible"


def test_scan_batch_stable_batch_no_hits():
    start = datetime(2026, 6, 1, 0, 0, 0)
    samples = _series(start, 2, _stable(30))
    assert scan_batch(samples, samples[25][0], "ph") == []


def test_scan_batch_old_outlier_not_reevaluated():
    start = datetime(2026, 6, 1, 0, 0, 0)
    # outlier sits in the OLD part of the window; the new burst is stable
    values = _stable(5) + [12.0] + _stable(10) + [7.0, 7.1, 7.0]
    samples = _series(start, 2, values)
    hits = scan_batch(samples, samples[16][0], "ph")
    assert hits == []


def test_scan_batch_insufficient_history_no_spike():
    start = datetime(2026, 6, 1, 0, 0, 0)
    # whole window IS the burst — fewer than SPIKE_MIN_POINTS priors
    samples = _series(start, 2, [7.0, 7.1, 12.0, 7.0])
    assert scan_batch(samples, samples[0][0], "ph") == []


def test_flatline_recent_run_within_longer_window():
    # varying for a while, then STUCK for the last ~16 min -> flatline
    start = datetime(2026, 6, 1, 0, 0, 0)
    values = [7.2, 7.4, 7.1, 7.3, 6.9] + [8.0] * 9  # last 9 identical, 2-min apart = 16 min
    samples = _series(start, 2, values)
    r = check_flatline(samples, "cod")
    assert r is not None and r.anomaly_type == "flatline"


def test_flatline_short_recent_run_not_flagged():
    # stuck only for the last ~8 min (5 points) -> below 15 min, not flatline
    start = datetime(2026, 6, 1, 0, 0, 0)
    values = [7.2, 7.4, 7.1, 7.3, 6.9, 7.0] + [8.0] * 5  # last 5 identical = 8 min
    samples = _series(start, 2, values)
    assert check_flatline(samples, "cod") is None


def test_flatline_constant_zero_long_run():
    # the production case: cod stuck at 0 across a long 2-min-spaced window
    start = datetime(2026, 6, 1, 0, 0, 0)
    samples = _series(start, 2, [0.0] * 30)  # 58 min of zeros
    r = check_flatline(samples, "cod")
    assert r is not None and r.anomaly_type == "flatline"


@pytest.mark.anyio
async def test_anomaly_alert_uses_normalized_measurement_timestamp(db_session):
    site = Site(uid="ANOMALY-TS", name="Test", company_name="C", is_active=True)
    db_session.add(site)
    await db_session.flush()
    measurement_ts = datetime(2026, 8, 1, 16, 30, tzinfo=timezone(timedelta(hours=7)))

    await _maybe_create_alert(
        db_session,
        site.id,
        "DEV-1",
        "ph",
        13.0,
        AnomalyResult("implausible", "danger", "outside range"),
        event_ts=measurement_ts,
    )
    await db_session.commit()

    alert = (await db_session.execute(select(Alert))).scalar_one()
    assert as_utc(alert.triggered_at) == datetime(2026, 8, 1, 9, 30, tzinfo=timezone.utc)


@pytest.mark.anyio
async def test_sensor_health_ignores_older_measurement_after_newer_state(db_session):
    site = Site(uid="ANOMALY-HEALTH-MONOTONIC", name="Test", company_name="C", is_active=True)
    db_session.add(site)
    await db_session.flush()
    newer = datetime(2026, 8, 1, 0, 10, tzinfo=timezone.utc)
    older = datetime(2026, 8, 1, 0, 5, tzinfo=timezone.utc)

    await _upsert_health(db_session, site.id, "ph", 7.0, None, newer)
    await db_session.commit()
    await _upsert_health(
        db_session,
        site.id,
        "ph",
        13.0,
        AnomalyResult("implausible", "danger", "older bad measurement"),
        older,
    )
    await db_session.commit()

    health = (
        await db_session.execute(
            select(SensorHealth).where(
                SensorHealth.site_id == site.id,
                SensorHealth.field == "ph",
            )
        )
    ).scalar_one()
    assert as_utc(health.updated_at) == newer
    assert health.status == "ok"
    assert health.anomaly_type is None
    assert health.reason is None
    assert health.last_value == 7.0


# ── Never-installed optional sensors ───────────────────────────────────

def _use_test_session(monkeypatch, db_session):
    class ExistingSessionContext:
        async def __aenter__(self):
            return db_session

        async def __aexit__(self, exc_type, exc, traceback):
            return False

    monkeypatch.setattr("app.core.db.SessionLocal", lambda: ExistingSessionContext())


async def _zero_nh3n_burst(db_session, uid, *, earlier_nh3n=None):
    from app.models.models import SensorData
    site = Site(uid=uid, name=uid, company_name="C", is_active=True)
    db_session.add(site)
    await db_session.flush()
    base = datetime(2026, 8, 10, tzinfo=timezone.utc)
    if earlier_nh3n is not None:
        ts = (base - timedelta(days=3)).replace(tzinfo=None)
        db_session.add(SensorData(site_id=site.id, ts=ts, ph=7.0, nh3n=earlier_nh3n))
    readings = []
    for index in range(30):
        ts = base + timedelta(minutes=2 * index)
        reading = {"ts": ts, "ph": 7.0 + (index % 3) * 0.1, "nh3n": 0.0}
        readings.append(reading)
        db_session.add(SensorData(site_id=site.id, ts=ts.replace(tzinfo=None),
                                  ph=reading["ph"], nh3n=0.0))
    await db_session.commit()
    return site, readings


@pytest.mark.anyio
async def test_never_installed_optional_sensor_does_not_alarm(db_session, monkeypatch):
    from app.models.models import SensorData
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, readings = await _zero_nh3n_burst(db_session, "NOT-INSTALLED")

    await detect_realtime(site.id, site.uid, None, readings)

    alerts = (await db_session.execute(select(Alert).where(Alert.site_id == site.id))).scalars().all()
    assert alerts == []
    flagged = (await db_session.execute(
        select(SensorData).where(SensorData.site_id == site.id, SensorData.quality_flag.isnot(None))
    )).scalars().all()
    assert flagged == []
    health = (await db_session.execute(select(SensorHealth).where(
        SensorHealth.site_id == site.id, SensorHealth.field == "nh3n"))).scalar_one()
    assert health.status == "inactive"


@pytest.mark.anyio
async def test_never_installed_sensor_resolves_existing_flatline_alert(db_session, monkeypatch):
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, readings = await _zero_nh3n_burst(db_session, "NOT-INSTALLED-OLD-ALERT")
    db_session.add(Alert(site_id=site.id, field="nh3n", value=0.0, threshold_type="danger",
                         status="active", triggered_at=datetime(2026, 7, 1, tzinfo=timezone.utc),
                         category="data_quality", anomaly_type="flatline", detail="stuck"))
    await db_session.commit()

    await detect_realtime(site.id, site.uid, None, readings)

    alert = (await db_session.execute(
        select(Alert).where(Alert.site_id == site.id).execution_options(populate_existing=True)
    )).scalar_one()
    assert alert.status == "resolved"
    assert alert.resolved_at is not None
    assert "tidak terpasang" in alert.followup_note


@pytest.mark.anyio
async def test_recently_working_sensor_stuck_at_zero_still_alarms(db_session, monkeypatch):
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, readings = await _zero_nh3n_burst(db_session, "STUCK-AT-ZERO", earlier_nh3n=4.2)

    await detect_realtime(site.id, site.uid, None, readings)

    alert = (await db_session.execute(select(Alert).where(Alert.site_id == site.id))).scalar_one()
    assert (alert.field, alert.anomaly_type) == ("nh3n", "flatline")


# ── Backfilled (late) bursts ───────────────────────────────────────────
# A logger resending its backlog delivers bursts OLDER than data the site
# already holds. The detection window must stop at the burst's anchor (an
# unbounded window scanned weeks of rows with an O(n²) median → gunicorn
# WORKER TIMEOUT + lock waits in prod, 2026-10-18), and alert state must
# follow the newest data only.

async def _site_with_newer_data(db_session, uid, newer_ph):
    from app.models.models import SensorData
    site = Site(uid=uid, name=uid, company_name="C", is_active=True)
    db_session.add(site)
    await db_session.flush()
    burst_start = datetime(2026, 9, 13, tzinfo=timezone.utc)
    newer_ts = burst_start + timedelta(days=30)
    db_session.add(SensorData(site_id=site.id, ts=newer_ts.replace(tzinfo=None), ph=newer_ph))
    return site, burst_start, newer_ts


async def _store_burst(db_session, site, start, ph_values):
    from app.models.models import SensorData
    readings = []
    for index, ph in enumerate(ph_values):
        ts = start + timedelta(minutes=2 * index)
        readings.append({"ts": ts, "ph": ph})
        db_session.add(SensorData(site_id=site.id, ts=ts.replace(tzinfo=None), ph=ph))
    await db_session.commit()
    return readings


@pytest.mark.anyio
async def test_backfilled_burst_does_not_scan_rows_after_its_anchor(db_session, monkeypatch):
    from app.models.models import SensorData
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, start, newer_ts = await _site_with_newer_data(db_session, "BACKFILL-WINDOW", newer_ph=15.0)
    readings = await _store_burst(db_session, site, start, [7.0 + (i % 3) * 0.1 for i in range(30)])

    await detect_realtime(site.id, site.uid, None, readings)

    newer = (await db_session.execute(select(SensorData).where(
        SensorData.site_id == site.id, SensorData.ts == newer_ts.replace(tzinfo=None),
    ).execution_options(populate_existing=True))).scalar_one()
    assert newer.quality_flag is None


@pytest.mark.anyio
async def test_backfilled_burst_flags_rows_but_leaves_alerts_alone(db_session, monkeypatch):
    from app.models.models import SensorData
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, start, _ = await _site_with_newer_data(db_session, "BACKFILL-ALERTS", newer_ph=7.0)
    phs = [7.0 + (i % 3) * 0.1 for i in range(30)]
    phs[-1] = 15.0  # implausible reading inside the late burst
    readings = await _store_burst(db_session, site, start, phs)

    await detect_realtime(site.id, site.uid, None, readings)

    alerts = (await db_session.execute(select(Alert).where(Alert.site_id == site.id))).scalars().all()
    assert alerts == []
    bad = (await db_session.execute(select(SensorData).where(
        SensorData.site_id == site.id,
        SensorData.ts == (start + timedelta(minutes=58)).replace(tzinfo=None),
    ).execution_options(populate_existing=True))).scalar_one()
    assert bad.quality_flag == "sensor_error"


@pytest.mark.anyio
async def test_backfilled_not_installed_burst_keeps_existing_alert(db_session, monkeypatch):
    from app.models.models import SensorData
    from app.utils.anomaly_engine import detect_realtime
    _use_test_session(monkeypatch, db_session)
    site, readings = await _zero_nh3n_burst(db_session, "BACKFILL-NOT-INSTALLED")
    db_session.add_all([
        SensorData(site_id=site.id, ts=datetime(2026, 9, 10), ph=7.0, nh3n=0.0),
        Alert(site_id=site.id, field="nh3n", value=0.0, threshold_type="danger",
              status="active", triggered_at=datetime(2026, 9, 1, tzinfo=timezone.utc),
              category="data_quality", anomaly_type="flatline", detail="stuck"),
    ])
    await db_session.commit()

    await detect_realtime(site.id, site.uid, None, readings)

    alert = (await db_session.execute(
        select(Alert).where(Alert.site_id == site.id).execution_options(populate_existing=True)
    )).scalar_one()
    assert alert.status == "active"
