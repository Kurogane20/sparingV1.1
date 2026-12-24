from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import logger
from app.models.models import (
    AlertRule,
    LoggerEvent,
    OperationalRule,
    SensorData,
    SensorHealth,
    Site,
    SiteMonitoringConfig,
)
from app.schemas.timeseries import (
    DebitEventContext,
    FieldStatistics,
    TssRapidEventContext,
    TimeseriesMeta,
    TimeseriesEvent,
    TimeseriesEventContext,
    TimeseriesPoint,
    TimeseriesResponse,
    TimeseriesSeries,
    TimeseriesThreshold,
)
from app.utils.anomaly_engine import check_implausible
from app.utils.delivery import owed_since
from app.utils.logger_diagnosis import duration_text
from app.utils.monitoring_config import (
    DEFAULT_CADENCE_SECONDS,
    DEFAULT_MAX_CHART_POINTS,
    DEFAULT_MAX_RANGE_DAYS,
    DEFAULT_STALE_AFTER_SECONDS,
    MAX_TIMESERIES_EVENTS,
    PARAMETER_META,
)
from app.utils.operational_rules import (
    FlowRuleConfig,
    RapidChangeRuleConfig,
    ThresholdConfig,
    derive_flow_state_events,
    derive_low_flow_tss_events,
    derive_rapid_change_detection,
)
from app.utils.quality import field_quality_ok
from app.utils.still_value import (
    MAX_SILENCE,
    STILL_MIN_MINUTES,
    is_no_flow,
    minutes_between,
    no_flow_sentence,
    still_limit_minutes,
    still_sentence,
    still_since,
    value_runs,
)
from app.utils.time import as_utc
from app.utils.timeseries_helpers import (
    NormalizedReading,
    aggregate_field_points,
    availability_summary,
    choose_resolution_seconds,
    compute_field_availability,
    compute_field_statistics,
    normalize_sensor_rows,
    resolve_timeseries_window,
)


@dataclass(frozen=True)
class _SnapshotInputs:
    sensor_rows: list[object]
    sensor_predecessors: list[object]
    last_before: datetime | None   # the newest reading before the period, whatever its quality
    alert_rules: list[AlertRule]
    operational_rules: list[OperationalRule]
    sensor_health: list[SensorHealth]
    logger_events: list[LoggerEvent]


@dataclass(frozen=True)
class _EventCandidate:
    id: str
    ts: datetime
    end_ts: datetime | None
    type: str
    field: str | None
    severity: str
    direction: str | None
    label: str
    context: TimeseriesEventContext


@dataclass(frozen=True)
class _Remark:
    """One stretch of a parameter that belongs in the event list."""
    kind: str   # "still_value" | "no_flow" | "implausible" | "doubtful"
    field: str
    start: datetime
    end: datetime
    value: float | None


@dataclass(frozen=True)
class _StatusDetails:
    code: str
    label: str
    reason: str
    severity: str


_STATUS_DETAILS = {
    "sensor_error": _StatusDetails(
        "sensor_error", "Kesalahan Sensor", "explicit_sensor_error", "critical"
    ),
    "still_value": _StatusDetails(
        "warning", "Nilai Tidak Berubah", "still_value", "warning"
    ),
    "no_data": _StatusDetails(
        "no_data", "Tidak Ada Data", "no_finite_measurement", "warning"
    ),
    "stale": _StatusDetails(
        "no_data", "Tidak Ada Data", "stale_measurement", "warning"
    ),
    "critical": _StatusDetails(
        "critical", "Kritis", "danger_threshold_violated", "critical"
    ),
    "no_flow": _StatusDetails(
        "no_flow", "Tidak Ada Aliran", "no_flow_threshold_violated", "warning"
    ),
    "warning_threshold": _StatusDetails(
        "warning", "Peringatan", "warning_threshold_violated", "warning"
    ),
    "quality_check": _StatusDetails(
        "warning", "Peringatan", "quality_check_required", "warning"
    ),
    "rapid_change": _StatusDetails(
        "warning", "Peringatan", "rapid_change_detected", "warning"
    ),
    "low_flow": _StatusDetails(
        "warning", "Peringatan", "low_flow_detected", "warning"
    ),
    "normal": _StatusDetails(
        "normal", "Normal", "within_configured_limits", "info"
    ),
}

_SEVERITY_SORT = {"critical": 0, "warning": 1, "info": 2}
_MAJOR_GAP_MIN_MISSING_SLOTS = 3
_START_SLACK = timedelta(minutes=5)   # a logger notes its start just before or after its first reading
_LIFECYCLE = frozenset({"started", "stopping", "stopped"})
_Gap = tuple[datetime, datetime]      # the last reading before a gap and the first one after it


async def _load_sensor_predecessors(
    db: AsyncSession,
    *,
    site_id: int,
    fields: tuple[str, ...],
    sensor_columns: list,
    date_from: datetime,
) -> list[object]:
    predecessors: list[object] = []
    seen_keys: set[object] = set()
    for field in fields:
        column = getattr(SensorData, field)
        row = (await db.execute(
            select(*sensor_columns).where(
                SensorData.site_id == site_id,
                SensorData.ts < date_from,
                SensorData.op_status.is_(None),
                column.isnot(None),
                or_(
                    SensorData.quality_flag.is_(None),
                    SensorData.quality_flag != "sensor_error",
                    field_quality_ok(field),
                ),
            ).order_by(SensorData.ts.desc(), SensorData.id.desc()).limit(1)
        )).first()
        if row is None:
            continue
        key = getattr(row, "id", None)
        if key is None:
            key = (as_utc(row.ts), field)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        predecessors.append(row)
    return predecessors


async def _load_snapshot_inputs(
    db: AsyncSession,
    *,
    site_id: int,
    fields: tuple[str, ...],
    date_from: datetime,
    date_to: datetime,
) -> _SnapshotInputs:
    sensor_columns = [
        SensorData.id,
        SensorData.ts,
        SensorData.quality_flag,
        SensorData.quality_fields,
        SensorData.op_status,
        *(getattr(SensorData, field) for field in fields),
    ]
    sensor_rows = list((await db.execute(
        select(*sensor_columns).where(
            SensorData.site_id == site_id,
            SensorData.ts >= date_from,
            SensorData.ts < date_to,
        ).order_by(SensorData.ts.asc(), SensorData.id.asc())
    )).all())
    sensor_predecessors = await _load_sensor_predecessors(
        db,
        site_id=site_id,
        fields=fields,
        sensor_columns=sensor_columns,
        date_from=date_from,
    )
    last_before = as_utc(await db.scalar(
        select(func.max(SensorData.ts)).where(SensorData.site_id == site_id, SensorData.ts < date_from)
    ))
    alert_rules = list((await db.scalars(
        select(AlertRule).where(
            AlertRule.site_id == site_id,
            AlertRule.is_active.is_(True),
            AlertRule.field.in_(fields),
        )
    )).all())
    operational_rules = list((await db.scalars(
        select(OperationalRule).where(
            OperationalRule.site_id == site_id,
            OperationalRule.is_active.is_(True),
        )
    )).all())
    sensor_health = list((await db.scalars(
        select(SensorHealth).where(
            SensorHealth.site_id == site_id,
            SensorHealth.field.in_(fields),
            SensorHealth.updated_at >= date_from,
            SensorHealth.updated_at < date_to,
        )
    )).all())
    logger_events = list((await db.scalars(
        select(LoggerEvent).where(
            LoggerEvent.site_id == site_id,
            LoggerEvent.ts >= date_from,
            LoggerEvent.ts < date_to,
        ).order_by(LoggerEvent.ts.asc(), LoggerEvent.id.asc())
    )).all())
    return _SnapshotInputs(
        sensor_rows=sensor_rows,
        sensor_predecessors=sensor_predecessors,
        last_before=last_before,
        alert_rules=alert_rules,
        operational_rules=operational_rules,
        sensor_health=sensor_health,
        logger_events=logger_events,
    )


def _sensor_error_timestamps(
    health_rows: list[SensorHealth],
    rows: list[NormalizedReading],
    fields: tuple[str, ...],
) -> dict[str, set[datetime]]:
    errors = {field: set() for field in fields}
    row_timestamps = {row.ts for row in rows}
    for row in rows:
        if row.classification == "sensor_error":
            for field in fields:
                if row.values.get(field) is not None and row.flags_field(field):
                    errors[field].add(row.ts)
    for health in health_rows:
        if (
            health.field in errors
            and str(health.status).lower() == "bad"
            and as_utc(health.updated_at) in row_timestamps
        ):
            errors[health.field].add(as_utc(health.updated_at))
    return errors


async def _judge_sensor_errors(
    db: AsyncSession,
    site_id: int,
    rows: list[NormalizedReading],
    fields: tuple[str, ...],
    sensor_errors: dict[str, set[datetime]],
    hard_invalid: dict[str, dict[datetime, float]],
    has_flow_rule: bool,
) -> tuple[list[NormalizedReading], dict[str, set[datetime]], list[_Remark]]:
    """Say why a value was marked, once per stretch instead of once per delivery.

    A mark only tells that something was wrong. A value that stood still is
    measured again with today's limits, so a mark of the former, stricter rule
    (pH or debit after 15 minutes, a debit of 0) no longer counts as an error."""
    remarks: list[_Remark] = []
    kept: dict[str, set[datetime]] = {}
    dropped: dict[datetime, set[str]] = {}
    for field in fields:
        samples = [(row.ts, float(row.values[field])) for row in rows
                   if row.op_status is None and row.values.get(field) is not None]
        impossible = dict(hard_invalid[field])
        impossible.update((ts, value) for ts, value in samples
                          if ts in sensor_errors[field] and check_implausible(field, value))
        kept[field] = set(sensor_errors[field])

        open_remark: _Remark | None = None
        for ts, value in sorted({**dict(samples), **impossible}.items()):
            if ts not in impossible:
                open_remark = None
            elif open_remark is None or ts - open_remark.end > MAX_SILENCE:
                open_remark = _Remark("implausible", field, ts, ts, value)
                remarks.append(open_remark)
            else:
                open_remark = replace(open_remark, end=ts, value=value)
                remarks[-1] = open_remark

        marked = sorted(kept[field] - impossible.keys())
        for start, end, value in value_runs(samples):
            marks = marked[bisect_left(marked, start):bisect_right(marked, end)]
            no_flow = is_no_flow(field, value)
            if not marks and (not no_flow or has_flow_rule):
                continue
            if start == samples[0][0]:
                start = await still_since(db, site_id, field, value, start)
            minutes = minutes_between(start, end)
            if no_flow and minutes >= STILL_MIN_MINUTES:
                if not has_flow_rule:
                    remarks.append(_Remark("no_flow", field, start, end, value))
            elif marks and minutes >= still_limit_minutes(field):
                remarks.append(_Remark("still_value", field, start, end, value))
                continue
            elif minutes < STILL_MIN_MINUTES:
                remarks.extend(_Remark("doubtful", field, ts, ts, value) for ts in marks)
                continue
            kept[field].difference_update(marks)
            for ts in marks:
                dropped.setdefault(ts, set()).add(field)

    def without_dropped_marks(row: NormalizedReading) -> NormalizedReading:
        gone = dropped.get(row.ts)
        if not gone or row.classification != "sensor_error":
            return row
        left = (row.flagged_fields if row.flagged_fields is not None else frozenset(fields)) - gone
        if left:
            return replace(row, flagged_fields=left)
        return replace(row, flagged_fields=None, quality_flag=None, classification="accepted")

    return [without_dropped_marks(row) for row in rows], kept, remarks


def _field_samples(
    rows: list[NormalizedReading], field: str, sensor_errors: set[datetime]
) -> list[tuple[NormalizedReading, float]]:
    return [
        (row, float(row.values[field]))
        for row in rows
        if row.op_status is None
        and row.ts not in sensor_errors
        and row.values.get(field) is not None
    ]


def _accepted_measurement_rows(
    rows: list[NormalizedReading],
    fields: tuple[str, ...],
    sensor_errors: dict[str, set[datetime]],
) -> list[NormalizedReading]:
    # A row is a delivered measurement when at least one requested field holds
    # a value that is not itself in error — another field's error doesn't count.
    return [
        row
        for row in rows
        if row.op_status is None
        and any(
            row.values.get(field) is not None and row.ts not in sensor_errors[field]
            for field in fields
        )
    ]


def _hard_invalid_values(
    raw_rows: list[object],
    normalized_rows: list[NormalizedReading],
    fields: tuple[str, ...],
) -> dict[str, dict[datetime, float]]:
    normalized_by_timestamp = {row.ts: row for row in normalized_rows}
    invalid = {field: {} for field in fields}
    for raw_row in raw_rows:
        timestamp = as_utc(raw_row.ts)
        normalized = normalized_by_timestamp.get(timestamp)
        if normalized is None:
            continue
        for field in fields:
            raw_value = getattr(raw_row, field)
            if raw_value is None or normalized.values[field] is not None:
                continue
            try:
                finite_raw = float(raw_value)
            except (TypeError, ValueError, OverflowError):
                continue
            if math.isfinite(finite_raw):
                invalid[field][timestamp] = finite_raw
    return invalid


def _current_field_observation(
    rows: list[NormalizedReading],
    field: str,
    sensor_errors: set[datetime],
    hard_invalid: dict[datetime, float],
) -> tuple[datetime | None, float | None, str | None]:
    candidates: list[tuple[datetime, int, float | None, str]] = []
    for row in rows:
        if row.op_status == -3:
            candidates.append((row.ts, 1, None, "sensor_error"))
        elif row.ts in hard_invalid:
            candidates.append(
                (row.ts, 1, hard_invalid[row.ts], "sensor_error")
            )
        elif row.ts in sensor_errors:
            value = row.values.get(field)
            candidates.append(
                (
                    row.ts,
                    1,
                    float(value) if value is not None else None,
                    "sensor_error",
                )
            )
        elif row.op_status is None and row.values.get(field) is not None:
            quality = row.classification if row.flags_field(field) else "valid"
            candidates.append((row.ts, 0, float(row.values[field]), quality))
    if not candidates:
        return None, None, None
    timestamp, _, value, quality = max(candidates, key=lambda item: (item[0], item[1]))
    return timestamp, value, quality


def _flagged_count(
    rows: list[NormalizedReading],
    field: str,
    sensor_errors: set[datetime],
    hard_invalid: dict[datetime, float],
) -> int:
    flagged = {
        row.ts
        for row in rows
        if row.op_status is None
        and (
            row.values.get(field) is not None
            or row.ts in hard_invalid
        )
        and (
            row.flags_field(field)
            or row.ts in sensor_errors
            or row.ts in hard_invalid
        )
    }
    return len(flagged)


def _field_status_details(
    current: float | None,
    current_quality: str | None,
    alert_rule: AlertRule | None,
    event_reason: str | None,
    is_stale: bool,
    stands_still: bool = False,
) -> _StatusDetails:
    if stands_still:
        return _STATUS_DETAILS["still_value"]
    if current_quality == "sensor_error":
        return _STATUS_DETAILS["sensor_error"]
    if current is None:
        return _STATUS_DETAILS["no_data"]
    if is_stale:
        return _STATUS_DETAILS["stale"]

    def outside(minimum: float | None, maximum: float | None) -> bool:
        return ((minimum is not None and current < minimum)
                or (maximum is not None and current > maximum))

    if alert_rule is not None and outside(alert_rule.danger_min, alert_rule.danger_max):
        return _STATUS_DETAILS["critical"]
    if event_reason == "no_flow_active":
        return _STATUS_DETAILS["no_flow"]
    if alert_rule is not None and outside(alert_rule.warning_min, alert_rule.warning_max):
        return _STATUS_DETAILS["warning_threshold"]
    if current_quality == "check_required":
        return _STATUS_DETAILS["quality_check"]
    if event_reason == "rapid_change_detected":
        return _STATUS_DETAILS["rapid_change"]
    if event_reason == "low_flow_detected":
        return _STATUS_DETAILS["low_flow"]
    return _STATUS_DETAILS["normal"]


def _threshold(field: str, rule: AlertRule | None) -> TimeseriesThreshold:
    metadata = PARAMETER_META[field]
    if rule is None:
        return TimeseriesThreshold(
            warning_min=None,
            warning_max=None,
            danger_min=None,
            danger_max=None,
            unit=metadata["unit"],
            label=metadata["label"],
            regulation=None,
            source="unconfigured",
        )
    return TimeseriesThreshold(
        warning_min=rule.warning_min,
        warning_max=rule.warning_max,
        danger_min=rule.danger_min,
        danger_max=rule.danger_max,
        unit=metadata["unit"],
        label=rule.reference_label or metadata["label"],
        regulation=rule.regulation,
        source="site_alert_rule",
    )


def _event_id(
    site_uid: str,
    source: str,
    rule_key: str,
    field: str | None,
    timestamp: datetime,
) -> str:
    return ":".join(
        (site_uid, source, rule_key, field or "-", as_utc(timestamp).isoformat())
    )


def _normalise_severity(value: str | None) -> str:
    severity = str(value or "info").lower()
    if severity in {"critical", "error", "danger"}:
        return "critical"
    if severity in {"warning", "warn"}:
        return "warning"
    return "info"


def _threshold_violation(
    value: float, rule: AlertRule
) -> tuple[str, str] | None:
    if rule.danger_min is not None and value < rule.danger_min:
        return "danger", "down"
    if rule.danger_max is not None and value > rule.danger_max:
        return "danger", "up"
    if rule.warning_min is not None and value < rule.warning_min:
        return "warning", "down"
    if rule.warning_max is not None and value > rule.warning_max:
        return "warning", "up"
    return None


def _missing_slots_between(
    previous: datetime, current: datetime, cadence_seconds: int
) -> int:
    if cadence_seconds <= 0:
        return 0
    return max(
        0,
        int((current - previous).total_seconds() // cadence_seconds) - 1,
    )


def _is_major_gap(
    previous: datetime, current: datetime, cadence_seconds: int
) -> bool:
    return (
        _missing_slots_between(previous, current, cadence_seconds)
        >= _MAJOR_GAP_MIN_MISSING_SLOTS
    )


def _major_gap_boundaries(
    rows: list[NormalizedReading], cadence_seconds: int
) -> tuple[datetime, ...]:
    return tuple(
        current.ts
        for previous, current in zip(rows, rows[1:])
        if _is_major_gap(previous.ts, current.ts, cadence_seconds)
    )


def _continuity_segment_indices(
    timestamps: list[datetime], boundaries: tuple[datetime, ...]
) -> list[int]:
    """Assign sorted timestamps to continuity segments in one linear walk."""
    segments: list[int] = []
    boundary_index = 0
    for timestamp in timestamps:
        while (
            boundary_index < len(boundaries)
            and boundaries[boundary_index] <= timestamp
        ):
            boundary_index += 1
        segments.append(boundary_index)
    return segments


def _threshold_events(
    site_uid: str,
    samples_by_field: dict[str, list[tuple[NormalizedReading, float]]],
    predecessor_samples: dict[str, tuple[NormalizedReading, float] | None],
    rules_by_field: dict[str, AlertRule],
    continuity_segments: dict[datetime, int],
) -> list[_EventCandidate]:
    events: list[_EventCandidate] = []
    for field in sorted(samples_by_field):
        rule = rules_by_field.get(field)
        if rule is None:
            continue
        predecessor = predecessor_samples.get(field)
        previous_segment = (
            continuity_segments[predecessor[0].ts]
            if predecessor is not None
            else None
        )
        active_index: int | None = None
        active_key = (
            _threshold_violation(predecessor[1], rule)
            if predecessor is not None
            else None
        )
        for row, value in samples_by_field[field]:
            segment = continuity_segments[row.ts]
            if previous_segment is not None and previous_segment != segment:
                active_index = None
                active_key = None
            violation = _threshold_violation(value, rule)
            if violation is None:
                active_index = None
                active_key = None
                previous_segment = segment
                continue
            level, direction = violation
            key = (level, direction)
            if active_key == key:
                if active_index is not None:
                    events[active_index] = replace(events[active_index], end_ts=row.ts)
                previous_segment = segment
                continue
            severity = "critical" if level == "danger" else "warning"
            level_label = "Bahaya" if level == "danger" else "Peringatan"
            events.append(
                _EventCandidate(
                    id=_event_id(site_uid, f"threshold_{level}", str(rule.id), field, row.ts),
                    ts=row.ts,
                    end_ts=row.ts,
                    type=f"threshold_{level}",
                    field=field,
                    severity=severity,
                    direction=direction,
                    label=f"Pelanggaran Ambang {level_label} {PARAMETER_META[field]['label']}",
                    context=TimeseriesEventContext(current=value),
                )
            )
            active_index = len(events) - 1
            active_key = key
            previous_segment = segment
    return events


def _row_events(
    site_uid: str,
    rows: list[NormalizedReading],
) -> list[_EventCandidate]:
    events: list[_EventCandidate] = []
    op_labels = {
        -1: ("Operasi Dihentikan", "warning"),
        -2: ("Kalibrasi", "info"),
        -3: ("Gangguan Perangkat", "critical"),
    }
    for row in rows:
        if row.op_status is not None:
            label, severity = op_labels.get(
                row.op_status, ("Status Operasional", "warning")
            )
            events.append(
                _EventCandidate(
                    id=_event_id(site_uid, "op_status", str(row.op_status), None, row.ts),
                    ts=row.ts,
                    end_ts=None,
                    type="op_status",
                    field=None,
                    severity=severity,
                    direction=None,
                    label=label,
                    context=TimeseriesEventContext(current=float(row.op_status)),
                )
            )
        if str(row.quality_flag or "").lower() in {
            "anomaly",
            "spike",
            "rapid_change",
            "rapid-change",
            "check_required",
        }:
            if row.flagged_fields is None:
                # Legacy row-level flag: the affected field is unknown.
                targets = [(None, next(
                    (float(value) for _, value in sorted(row.values.items()) if value is not None),
                    None,
                ))]
            else:
                # Only fields shown in this snapshot; a flag on another
                # parameter (e.g. NH3-N) is not an event of this chart.
                targets = [
                    (field, float(row.values[field]))
                    for field in sorted(row.flagged_fields)
                    if row.values.get(field) is not None
                ]
            for field, current in targets:
                events.append(
                    _EventCandidate(
                        id=_event_id(site_uid, "sensor_anomaly", "quality_flag", field, row.ts),
                        ts=row.ts,
                        end_ts=None,
                        type="sensor_anomaly",
                        field=field,
                        severity="warning",
                        direction=None,
                        # The only check that sets this flag looks for jumps.
                        label=f"Lonjakan {PARAMETER_META[field]['label']}" if field else "Anomali Sensor",
                        context=TimeseriesEventContext(current=current),
                    )
                )
    return events


def _remark_events(site_uid: str, remarks: list[_Remark]) -> list[_EventCandidate]:
    events: list[_EventCandidate] = []
    for remark in remarks:
        name = PARAMETER_META[remark.field]["label"]
        minutes = minutes_between(remark.start, remark.end)
        event_type, severity, label = {
            "still_value": ("still_value", "warning", still_sentence(remark.field, remark.value or 0.0, minutes)),
            "no_flow": ("no_flow", "info", no_flow_sentence(minutes)),
            "implausible": ("sensor_error", "critical", f"Nilai {name} tidak wajar"),
            "doubtful": ("sensor_error", "warning", f"Nilai {name} diragukan"),
        }[remark.kind]
        events.append(
            _EventCandidate(
                id=_event_id(site_uid, event_type, remark.kind, remark.field, remark.start),
                ts=remark.start,
                end_ts=remark.end if remark.end > remark.start else None,
                type=event_type,
                field=remark.field,
                severity=severity,
                direction=None,
                label=label,
                context=TimeseriesEventContext(current=remark.value),
            )
        )
    return events


def _gap_text(gap: _Gap) -> str:
    return duration_text((gap[1] - gap[0]).total_seconds() / 60)


def _starts_after_gaps(logger_rows: list[LoggerEvent], gaps: list[_Gap]) -> dict[_Gap, LoggerEvent]:
    """The start that brought the readings back after each gap in which the logger was off."""
    found = {}
    for gap in gaps:
        last, back = gap
        near = [(as_utc(row.ts), row) for row in logger_rows if last < as_utc(row.ts) <= back + _START_SLACK]
        starts = sorted((entry for entry in near if entry[1].type == "started"), key=lambda entry: entry[0])
        if not starts:
            continue
        # The last try before the readings returned, or a start noted just after them.
        _, start = next((entry for entry in reversed(starts) if entry[0] <= back), starts[0])
        ran = any(row.type not in _LIFECYCLE and last + _START_SLACK < ts < starts[0][0] for ts, row in near)
        if not ran:
            found[gap] = start
    return found


def _logger_events(
    site_uid: str, logger_rows: list[LoggerEvent], starts: dict[_Gap, LoggerEvent] | None = None,
) -> list[_EventCandidate]:
    off_before = {row.event_uid: gap for gap, row in (starts or {}).items()}
    labels = {
        "sensor_fail": "Kegagalan Sensor",
        "sensor_recover": "Sensor Pulih",
        "logger_offline": "Logger Terputus",
        "logger_online": "Logger Terhubung",
        "net_down": "Internet Terputus",
        "net_up": "Internet Tersambung",
        "started": "Logger Menyala",
        "stopping": "Logger Dimatikan",
        "stopped": "Logger Dimatikan",
    }

    def label_and_severity(logger: LoggerEvent) -> tuple[str, str]:
        severity = _normalise_severity(logger.severity)
        if logger.event_uid in off_before:
            return f"Logger hidup lagi setelah mati {_gap_text(off_before[logger.event_uid])}", "warning"
        if logger.type == "send_fail":
            # Detail is "gagal kirim: MM", "...: KLHK" or "...: MM+KLHK". A
            # KLHK-only failure doesn't affect this dashboard's data.
            targets = set(str(logger.detail or "").rsplit(":", 1)[-1].strip().split("+"))
            if targets == {"KLHK"}:
                return "Gagal Kirim ke KLHK", "info"
            if targets == {"MM", "KLHK"}:
                return "Gagal Kirim ke Server & KLHK", severity
            return "Gagal Kirim ke Server", severity
        return labels.get(logger.type, "Event Logger"), severity

    events = []
    for logger in logger_rows:
        label, severity = label_and_severity(logger)
        events.append(_EventCandidate(
            id=_event_id(site_uid, logger.type, logger.event_uid, None, logger.ts),
            ts=as_utc(logger.ts),
            end_ts=None,
            type=logger.type,
            field=None,
            severity=severity,
            direction=None,
            label=label,
            # received_at - ts is delivery latency, not an interval; operators
            # read it as "Interval: 0.0 menit", so it is not sent.
            context=TimeseriesEventContext(),
        ))
    return events


def _rapid_rule_config(rule: OperationalRule | None) -> RapidChangeRuleConfig | None:
    if rule is None or rule.window_seconds is None or rule.min_points is None:
        return None
    return RapidChangeRuleConfig(
        window_seconds=rule.window_seconds,
        min_points=rule.min_points,
        abs_delta=rule.abs_delta,
        percent_delta=rule.percent_delta,
        minimum_baseline=rule.minimum_baseline,
        trigger_mode=rule.trigger_mode or "any",
        cooldown_seconds=rule.cooldown_seconds or 0,
    )


def _flow_rule_config(rule: OperationalRule | None) -> FlowRuleConfig | None:
    if (
        rule is None
        or rule.no_flow_threshold is None
        or rule.low_flow_threshold is None
        or rule.recovery_threshold is None
    ):
        return None
    return FlowRuleConfig(
        no_flow_threshold=rule.no_flow_threshold,
        low_flow_threshold=rule.low_flow_threshold,
        recovery_threshold=rule.recovery_threshold,
        hold_seconds=rule.hold_seconds or 0,
        cooldown_seconds=rule.cooldown_seconds or 0,
    )


def _flow_event_candidate(
    site_uid: str, event, source_rule: OperationalRule
) -> _EventCandidate:
    labels = {
        "flow_drop": "Penurunan Aliran",
        "no_flow": "Tidak ada aliran",
        "flow_restored": "Aliran Pulih",
        "low_flow_tss_check": "Perlu Pemeriksaan TSS saat Aliran Rendah",
    }
    context_value = event.context.get("value")
    context = TimeseriesEventContext(
        current=float(context_value) if context_value is not None else None
    )
    if event.event_type == "low_flow_tss_check":
        debit_context = event.context["debit"]
        tss_context = event.context["tss"]
        context = TimeseriesEventContext(
            current=float(tss_context["current"]),
            debit=DebitEventContext(
                value=float(debit_context["value"]),
                flow_state=str(debit_context["flow_state"]),
            ),
            tss=TssRapidEventContext(
                baseline=float(tss_context["baseline"]),
                current=float(tss_context["current"]),
                delta=float(tss_context["delta"]),
                percent=float(tss_context["percent"]),
            ),
            tss_event_id=str(event.context["tss_event_id"]),
        )
    return _EventCandidate(
        id=_event_id(
            site_uid,
            event.event_type,
            str(source_rule.id),
            event.field,
            event.start_at,
        ),
        ts=event.start_at,
        end_ts=event.end_at,
        type=event.event_type,
        field=event.field,
        severity=(
            "critical"
            if event.event_type == "low_flow_tss_check"
            and event.severity == "critical"
            else "info" if event.event_type == "flow_restored" else "warning"
        ),
        direction=event.direction,
        label=labels[event.event_type],
        context=context,
    )


def _operational_events(
    *,
    site_uid: str,
    samples_by_field: dict[str, list[tuple[NormalizedReading, float]]],
    operational_rules: list[OperationalRule],
    alert_rules: dict[str, AlertRule],
    cadence_seconds: int,
) -> tuple[list[_EventCandidate], dict[str, str], str | None, bool]:
    events: list[_EventCandidate] = []
    current_reasons: dict[str, str] = {}
    derivation_failed = False
    rapid_rules = {
        rule.field: rule
        for rule in operational_rules
        if rule.rule_type == "rapid_change"
    }
    rapid_detections = {}
    for field in sorted(rapid_rules):
        config = _rapid_rule_config(rapid_rules[field])
        if config is None or field not in samples_by_field:
            continue
        samples = [(row.ts, value) for row, value in samples_by_field[field]]
        try:
            detection = derive_rapid_change_detection(
                samples, config, field=field
            )
            rapid_detections[field] = detection
            for event in detection.events:
                events.append(
                    _EventCandidate(
                        id=_event_id(
                            site_uid,
                            event.event_type,
                            str(rapid_rules[field].id),
                            field,
                            event.start_at,
                        ),
                        ts=event.start_at,
                        end_ts=event.end_at,
                        type=event.event_type,
                        field=field,
                        severity="warning",
                        direction=event.direction,
                        label="Perubahan Cepat",
                        context=TimeseriesEventContext(
                            baseline=float(event.context["baseline"]),
                            current=float(event.context["value"]),
                            delta=event.delta,
                            percent=float(event.context["percent_delta"]),
                            points=event.point_count,
                        ),
                    )
                )
            if detection.current_direction is not None:
                current_reasons[field] = "rapid_change_detected"
        except Exception:
            derivation_failed = True
            rapid_detections.pop(field, None)
            logger.exception(
                "Timeseries event derivation failed "
                f"site={site_uid} detector=rapid field={field} "
                f"rule_id={rapid_rules[field].id}"
            )

    flow_rule = next(
        (rule for rule in operational_rules if rule.rule_type == "flow_state" and rule.field == "debit"),
        None,
    )
    flow_config = _flow_rule_config(flow_rule)
    if flow_config is None or "debit" not in samples_by_field:
        return events, current_reasons, None, derivation_failed

    try:
        flow_detection = derive_flow_state_events(
            [(row.ts, value) for row, value in samples_by_field["debit"]],
            flow_rule=flow_config,
            max_gap_seconds=cadence_seconds * 1.5,
        )
    except Exception:
        logger.exception(
            "Timeseries event derivation failed "
            f"site={site_uid} detector=flow field=debit rule_id={flow_rule.id}"
        )
        return events, current_reasons, None, True
    try:
        events.extend(
            _flow_event_candidate(site_uid, event, flow_rule)
            for event in flow_detection.events
        )
    except Exception:
        derivation_failed = True
        logger.exception(
            "Timeseries event derivation failed "
            f"site={site_uid} detector=flow field=debit rule_id={flow_rule.id}"
        )

    compound_rule = next(
        (
            rule
            for rule in operational_rules
            if rule.rule_type == "low_flow_tss"
            and rule.field == "debit"
            and rule.secondary_field == "tss"
        ),
        None,
    )
    tss_rule = rapid_rules.get("tss") if compound_rule is not None else None
    tss_change_config = _rapid_rule_config(tss_rule)
    tss_alert = alert_rules.get("tss")
    tss_threshold = (
        ThresholdConfig(
            warning_min=tss_alert.warning_min,
            warning_max=tss_alert.warning_max,
            danger_min=tss_alert.danger_min,
            danger_max=tss_alert.danger_max,
        )
        if tss_alert is not None
        else None
    )
    if (
        compound_rule is not None
        and tss_change_config is not None
        and "tss" in rapid_detections
    ):
        try:
            compound_events = derive_low_flow_tss_events(
                flow_detection.intervals,
                rapid_detections["tss"].events,
                tss_threshold=tss_threshold,
                cooldown_seconds=tss_change_config.cooldown_seconds,
            )
            events.extend(
                _flow_event_candidate(site_uid, event, compound_rule)
                for event in compound_events
            )
        except Exception:
            derivation_failed = True
            logger.exception(
                "Timeseries event derivation failed "
                f"site={site_uid} detector=compound field=debit+tss "
                f"rule_id={compound_rule.id}"
            )
    flow_state = flow_detection.final_state
    if flow_state == "low_flow":
        current_reasons["debit"] = "low_flow_detected"
    elif flow_state == "no_flow":
        current_reasons["debit"] = "no_flow_active"
    return events, current_reasons, flow_state, derivation_failed


def _major_gap_events(
    site_uid: str, gaps: list[_Gap], starts: dict[_Gap, LoggerEvent], cadence_seconds: int,
) -> list[_EventCandidate]:
    events: list[_EventCandidate] = []
    for gap in gaps:
        previous, current = gap
        start = previous + timedelta(seconds=cadence_seconds)
        events.append(
            _EventCandidate(
                id=_event_id(site_uid, "data_gap", f"cadence-{cadence_seconds}", None, start),
                ts=start,
                end_ts=current - timedelta(seconds=cadence_seconds),
                type="data_gap",
                field=None,
                severity="warning",
                direction=None,
                label=f"Data kosong {_gap_text(gap)}" + (" karena logger mati" if gap in starts else ""),
                context=TimeseriesEventContext(
                    interval_seconds=_missing_slots_between(previous, current, cadence_seconds) * cadence_seconds
                ),
            )
        )
    return events


def _cap_events(
    events: list[_EventCandidate],
) -> tuple[list[TimeseriesEvent], int, bool]:
    unique = {event.id: event for event in events}
    uncapped = list(unique.values())
    ranked = sorted(
        uncapped,
        key=lambda event: (
            _SEVERITY_SORT[event.severity],
            -event.ts.timestamp(),
            event.type,
            event.field or "",
            event.id,
        ),
    )
    retained = ranked[:MAX_TIMESERIES_EVENTS]
    retained.sort(
        key=lambda event: (
            event.ts,
            _SEVERITY_SORT[event.severity],
            event.type,
            event.field or "",
            event.id,
        )
    )
    return (
        [
            TimeseriesEvent(
                id=event.id,
                ts=event.ts,
                end_ts=event.end_ts,
                type=event.type,
                field=event.field,
                severity=event.severity,
                direction=event.direction,
                label=event.label,
                context=event.context,
            )
            for event in retained
        ],
        len(uncapped),
        len(uncapped) > MAX_TIMESERIES_EVENTS,
    )


def _rounded(value: float | None, field: str) -> float | None:
    return None if value is None else round(value, PARAMETER_META[field]["decimals"])


async def build_timeseries_response(
    db: AsyncSession,
    *,
    site: Site,
    preset: str | None,
    date_from: datetime | None,
    date_to: datetime | None,
    fields: tuple[str, ...],
    max_points: int | None,
    now_utc: datetime | None = None,
) -> TimeseriesResponse:
    config = await db.scalar(
        select(SiteMonitoringConfig).where(SiteMonitoringConfig.site_id == site.id)
    )
    cadence_seconds = config.cadence_seconds if config else DEFAULT_CADENCE_SECONDS
    configured_max_points = config.max_chart_points if config else DEFAULT_MAX_CHART_POINTS
    max_range_days = config.max_range_days if config else DEFAULT_MAX_RANGE_DAYS
    if max_points is not None and max_points <= 0:
        raise ValueError("invalid_max_points")
    effective_max_points = min(max_points or configured_max_points, configured_max_points)
    range_preset = "custom" if date_from is not None or date_to is not None else (preset or "today")
    try:
        window = resolve_timeseries_window(
            range_preset,
            timezone_name=site.timezone,
            date_from=date_from,
            date_to=date_to,
            now_utc=now_utc,
            max_range_days=max_range_days,
        )
    except ValueError as exc:
        if str(exc) == "range_too_large":
            raise ValueError(f"range_too_large:max_range_days={max_range_days}") from None
        raise

    resolution_seconds = choose_resolution_seconds(
        (window.date_to - window.date_from).total_seconds(),
        max_points=effective_max_points,
        cadence_seconds=cadence_seconds,
    )
    generated_at = as_utc(now_utc or datetime.now(timezone.utc))
    snapshot = await _load_snapshot_inputs(
        db,
        site_id=site.id,
        fields=fields,
        date_from=window.date_from,
        date_to=window.date_to,
    )
    normalized_rows, normalization_warnings = normalize_sensor_rows(
        snapshot.sensor_rows, fields=fields
    )
    predecessor_rows, _ = normalize_sensor_rows(
        snapshot.sensor_predecessors,
        fields=fields,
    )
    sensor_errors = _sensor_error_timestamps(
        snapshot.sensor_health, normalized_rows, fields
    )
    hard_invalid = _hard_invalid_values(
        snapshot.sensor_rows, normalized_rows, fields
    )
    for field in fields:
        sensor_errors[field].update(hard_invalid[field])
    has_flow_rule = _flow_rule_config(next(
        (rule for rule in snapshot.operational_rules if rule.rule_type == "flow_state" and rule.field == "debit"), None,
    )) is not None
    normalized_rows, sensor_errors, remarks = await _judge_sensor_errors(
        db, site.id, normalized_rows, fields, sensor_errors, hard_invalid, has_flow_rule
    )
    accepted_measurement_rows = _accepted_measurement_rows(
        normalized_rows, fields, sensor_errors
    )
    rules_by_field = {rule.field: rule for rule in snapshot.alert_rules}
    stale_after_seconds = config.stale_after_seconds if config else DEFAULT_STALE_AFTER_SECONDS
    # While a live site is within its hourly sending round, what it read since its
    # newest arrival is on its way: the period is counted up to that arrival.
    live = window.date_to >= generated_at - timedelta(seconds=cadence_seconds)
    delivered_to = window.effective_to
    if live and normalized_rows and delivered_to - normalized_rows[-1].ts <= timedelta(seconds=stale_after_seconds):
        delivered_to = min(delivered_to, normalized_rows[-1].ts + timedelta(seconds=cadence_seconds))
    overall = availability_summary(
        [row.ts for row in accepted_measurement_rows if row.op_status is None and row.ts < delivered_to],
        window.date_from, delivered_to, cadence_seconds, snapshot.last_before,
    )
    times = [row.ts for row in normalized_rows]
    if times and snapshot.last_before is not None:
        times.insert(0, snapshot.last_before)
    gaps = [
        (previous, current) for previous, current in zip(times, times[1:])
        if cadence_seconds > 0 and _is_major_gap(previous, current, cadence_seconds)
    ]
    starts = _starts_after_gaps(snapshot.logger_events, gaps)

    series: dict[str, TimeseriesSeries] = {}
    statistics: dict[str, FieldStatistics] = {}
    field_samples = {
        field: _field_samples(normalized_rows, field, sensor_errors[field])
        for field in fields
    }
    predecessor_samples = {}
    for field in fields:
        samples = _field_samples(predecessor_rows, field, set())
        predecessor_samples[field] = samples[-1] if samples else None
    continuity_rows = sorted(
        [*predecessor_rows, *normalized_rows], key=lambda row: row.ts
    )
    continuity_breaks = _major_gap_boundaries(
        continuity_rows, cadence_seconds
    )
    continuity_timestamps = [row.ts for row in continuity_rows]
    continuity_segments = dict(
        zip(
            continuity_timestamps,
            _continuity_segment_indices(continuity_timestamps, continuity_breaks),
        )
    )
    event_candidates = [
        *_threshold_events(
            site.uid,
            field_samples,
            predecessor_samples,
            rules_by_field,
            continuity_segments,
        ),
        *_row_events(site.uid, normalized_rows),
        *_remark_events(site.uid, remarks),
        *_logger_events(site.uid, snapshot.logger_events, starts),
    ]
    (
        operational_events,
        current_event_reasons,
        current_flow_state,
        event_derivation_failed,
    ) = _operational_events(
        site_uid=site.uid,
        samples_by_field=field_samples,
        operational_rules=snapshot.operational_rules,
        alert_rules=rules_by_field,
        cadence_seconds=cadence_seconds,
    )
    event_candidates.extend(operational_events)
    newest = {field: row.ts for row in normalized_rows for field in fields if row.values.get(field) is not None}
    remarked_now = {(remark.field, remark.kind) for remark in remarks if remark.end == newest.get(remark.field)}
    if ("debit", "no_flow") in remarked_now:
        current_flow_state = "no_flow"
        current_event_reasons["debit"] = "no_flow_active"
    event_candidates.extend(
        _major_gap_events(site.uid, gaps, starts, cadence_seconds)
    )
    events, event_total, events_truncated = _cap_events(event_candidates)

    for field in fields:
        samples = field_samples[field]
        raw_stats = compute_field_statistics(
            normalized_rows,
            field,
            sensor_error_timestamps=sensor_errors[field],
            date_from=window.date_from,
            date_to=window.date_to,
        )
        availability = compute_field_availability(
            normalized_rows,
            field,
            window.date_from,
            window.date_to,
            cadence_seconds,
            sensor_error_timestamps=sensor_errors[field],
            effective_to=delivered_to,
            previous=snapshot.last_before,
        )
        current_ts, current, current_quality = _current_field_observation(
            normalized_rows,
            field,
            sensor_errors[field],
            hard_invalid[field],
        )
        is_stale = (
            current_ts is not None
            and window.effective_to - current_ts
            > timedelta(seconds=stale_after_seconds)
        )
        status = _field_status_details(
            current,
            current_quality,
            rules_by_field.get(field),
            current_event_reasons.get(field),
            is_stale,
            stands_still=current_quality == "sensor_error" and (field, "still_value") in remarked_now,
        )
        flow_state = None
        if field == "debit":
            if current_quality == "sensor_error":
                flow_state = "still_value" if status.reason == "still_value" else "sensor_error"
            elif current is None or is_stale:
                flow_state = "no_data"
            else:
                flow_state = current_flow_state
        statistics[field] = FieldStatistics(
            current=_rounded(current, field),
            current_ts=current_ts,
            current_quality=current_quality,
            avg=_rounded(raw_stats["avg"], field) if raw_stats else None,
            min=_rounded(raw_stats["min"], field) if raw_stats else None,
            max=_rounded(raw_stats["max"], field) if raw_stats else None,
            count=raw_stats["count"] if raw_stats else 0,
            flagged_count=_flagged_count(
                normalized_rows,
                field,
                sensor_errors[field],
                hard_invalid[field],
            ),
            availability_pct=round(availability.availability_pct, 1),
            flow_state=flow_state,
            status=status.code,
            status_label=status.label,
            status_reason=status.reason,
            status_severity=status.severity,
        )

    has_usable_data = any(field_samples.values())
    for field in fields:
        points = []
        if has_usable_data:
            points = [
                TimeseriesPoint(
                    ts=point.ts,
                    value=_rounded(point.value, field),
                    min=_rounded(point.min, field),
                    max=_rounded(point.max, field),
                    count=point.count,
                )
                for point in aggregate_field_points(
                    normalized_rows,
                    field,
                    window.date_from,
                    window.date_to,
                    resolution_seconds,
                    sensor_error_timestamps=sensor_errors[field],
                    cadence_seconds=cadence_seconds,
                )
            ]
        series[field] = TimeseriesSeries(
            label=PARAMETER_META[field]["label"],
            unit=PARAMETER_META[field]["unit"],
            points=points,
        )

    partial_reasons: list[str] = []
    if has_usable_data:
        # What a live site has not sent since its newest reading is late (stale_tail), not lost.
        owed = owed_since(normalized_rows[-1].ts, window.date_from, delivered_to, cadence_seconds) if live else 0

        def lost(field: str) -> bool:
            # A doubtful value and a calibration marker did arrive: they lower the
            # field's availability but are not missing.
            arrived = [row for row in normalized_rows if row.ts < delivered_to
                       and (row.op_status is not None or row.values.get(field) is not None)]
            return any(row.op_status is None for row in arrived) and availability_summary(
                [row.ts for row in arrived], window.date_from, delivered_to, cadence_seconds, snapshot.last_before,
            ).missing_slots > owed

        if any(lost(field) for field in fields):
            partial_reasons.append("missing_intervals")
        if any(
            field_samples[field]
            and window.effective_to - field_samples[field][-1][0].ts
            > timedelta(seconds=stale_after_seconds)
            for field in fields
        ):
            partial_reasons.append("stale_tail")
        if any(not field_samples[field] for field in fields):
            partial_reasons.append("field_missing")
    if events_truncated:
        partial_reasons.append("events_truncated")
    if event_derivation_failed:
        partial_reasons.append("event_derivation_failed")
        normalization_warnings.append("event_derivation_failed")

    return TimeseriesResponse(
        meta=TimeseriesMeta(
            site_uid=site.uid,
            timezone=site.timezone,
            date_from=window.date_from,
            date_to=window.date_to,
            generated_at=generated_at,
            rules_evaluated_at=generated_at,
            cadence_seconds=cadence_seconds,
            resolution_seconds=resolution_seconds,
            is_aggregated=resolution_seconds > cadence_seconds,
            max_points=effective_max_points,
            availability_pct=round(overall.availability_pct, 1),
            is_partial=bool(partial_reasons),
            partial_reasons=partial_reasons,
            normalization_warnings=normalization_warnings,
        ),
        series=series,
        statistics=statistics,
        thresholds={field: _threshold(field, rules_by_field.get(field)) for field in fields},
        events=events,
        event_total=event_total,
    )
