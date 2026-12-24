"""Logger events on the dashboard read as Indonesian sentences, not raw codes."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models.models import LoggerEvent
from app.utils.timeseries_service import _logger_events, _starts_after_gaps

TS = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _event(event_type, detail=None, severity="warning"):
    return LoggerEvent(site_id=1, event_uid=f"{event_type}-{detail}", type=event_type, ts=TS,
                       received_at=TS + timedelta(minutes=3), severity=severity, detail=detail)


@pytest.mark.parametrize("detail, label, severity", [
    ("gagal kirim: KLHK", "Gagal Kirim ke KLHK", "info"),
    ("gagal kirim: MM", "Gagal Kirim ke Server", "warning"),
    ("gagal kirim: MM+KLHK", "Gagal Kirim ke Server & KLHK", "warning"),
])
def test_send_fail_label_names_the_destination(detail, label, severity):
    [event] = _logger_events("S", [_event("send_fail", detail)])

    assert (event.label, event.severity) == (label, severity)


@pytest.mark.parametrize("event_type, label", [
    ("net_down", "Internet Terputus"),
    ("net_up", "Internet Tersambung"),
    ("started", "Logger Menyala"),
    ("stopped", "Logger Dimatikan"),
    ("stopping", "Logger Dimatikan"),
])
def test_logger_lifecycle_labels_are_indonesian(event_type, label):
    [event] = _logger_events("S", [_event(event_type, severity="info")])

    assert event.label == label


def _after_gap(events, minutes=429):
    gaps = [(TS - timedelta(minutes=minutes), TS + timedelta(seconds=20))]
    return _logger_events("S", events, _starts_after_gaps(events, gaps))


def test_a_start_after_a_gap_says_how_long_the_logger_was_off():
    [event] = _after_gap([_event("started", "previous_shutdown_clean=False", severity="info")])

    assert (event.label, event.severity) == ("Logger hidup lagi setelah mati 7 jam 9 menit", "warning")


def _at(minutes, kind="started"):
    event = _event(kind, f"at {minutes}", severity="info")
    event.ts = TS + timedelta(minutes=minutes)
    return event


def test_the_start_that_brought_the_readings_back_tells():
    # The reading returns 20 s after TS: tries before it failed, a restart after it is a new one.
    labels = [event.label for event in _after_gap([_at(-9), _at(0), _at(2)])]
    assert labels == ["Logger Menyala", "Logger hidup lagi setelah mati 7 jam 9 menit", "Logger Menyala"]

    [late] = _after_gap([_at(1)])       # noted just after the first reading
    assert late.label == "Logger hidup lagi setelah mati 7 jam 9 menit"


def test_a_logger_that_reported_during_the_gap_was_not_off():
    labels = [event.label for event in _after_gap([_at(-200, "net_down"), _at(0)])]
    assert labels == ["Internet Terputus", "Logger Menyala"]


def test_a_quick_restart_stays_plain():
    [quick] = _logger_events("S", [_event("started", severity="info")])
    assert (quick.label, quick.severity) == ("Logger Menyala", "info")


def test_logger_event_has_no_delivery_latency_as_interval():
    [event] = _logger_events("S", [_event("net_up", severity="info")])

    assert event.context.interval_seconds is None
