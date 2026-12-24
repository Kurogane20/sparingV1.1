// What the dashboard's trend charts say in words: the box at the pointer, the
// figures above the line, the names of the limits and the stretch that has not
// arrived yet. Pure functions, shared by the pH/TSS chart and the Debit chart.
import { isNearLimit, isOutsideLimit } from './dashboardStatus.js';
import { fieldLimits, finiteOrNull, formatDashboardTimestamp, formatDecimal, formatMeasurement } from './dashboardTimeseries.js';
import { zoneAbbr } from './helpers.js';

const LIVE_SLACK_MS = 15 * 60 * 1000;
const MAX_NOTES = 3;
const MUTED = '#5A7378';
const HAIRLINE = '#DCE6E6';
const PENDING_FILL = { waiting: '#E3ECEC', late: '#F8EDD6' };
const TONES = { breach: '#B4532E', near: '#E3A21A', ok: '#1F7A4D' };

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const pointsOf = (snapshot, field) => (Array.isArray(snapshot?.series?.[field]?.points) ? snapshot.series[field].points : []);
const eventsOf = (snapshot) => (Array.isArray(snapshot?.events) ? snapshot.events : []);
const zoneOf = (snapshot) => snapshot?.meta?.timezone || 'Asia/Jakarta';
const stepOf = (snapshot) => Math.max(0, finiteOrNull(snapshot?.meta?.resolution_seconds) ?? 0) * 1000;

/** ['24 Des 2026', '04:22'] in the site's time. */
function localParts(timestamp, timezone) {
  const [day, clock = ''] = formatDashboardTimestamp(timestamp, timezone).split(' • ');
  return [day, clock];
}

/** Tick label: the date at midnight, the clock everywhere else. */
export function timeTickLabel(timestamp, timezone) {
  const [day, clock] = localParts(timestamp, timezone);
  return clock === '00:00' ? day.split(' ').slice(0, 2).join(' ') : clock;
}

/**
 * Where readings stand against the limits, in words; null without a limit.
 * `low` and `high` differ when a point stands for several readings.
 */
export function limitVerdict({ low, high }, limits) {
  const min = finiteOrNull(limits?.danger_min);
  const max = finiteOrNull(limits?.danger_max);
  if (finiteOrNull(low) === null || finiteOrNull(high) === null || (min === null && max === null)) return null;
  const part = isOutsideLimit(low, limits) && isOutsideLimit(high, limits) ? '' : 'Sebagian bacaan ';
  const say = (text) => (part ? part + text[0].toLowerCase() + text.slice(1) : text);
  if (max !== null && high > max) return { tone: 'breach', text: say(`Melewati baku mutu (maks. ${formatMeasurement(max)})`) };
  if (min !== null && low < min) return { tone: 'breach', text: say(`Di bawah baku mutu (min. ${formatMeasurement(min)})`) };
  const nearHigh = isNearLimit(high, limits) && finiteOrNull(limits.warning_max) !== null && high > limits.warning_max;
  const nearLow = isNearLimit(low, limits) && finiteOrNull(limits.warning_min) !== null && low < limits.warning_min;
  const range = [min, max].filter((value) => value !== null).map(formatMeasurement).join('–');
  const bound = min !== null && max !== null ? range : `${max !== null ? 'maks.' : 'min.'} ${range}`;
  if (nearHigh || nearLow) return { tone: 'near', text: `Mendekati baku mutu (${bound})` };
  return { tone: 'ok', text: `Dalam baku mutu (${bound})` };
}

/** What happened at this moment, one line each. */
function notesAt(snapshot, field, from, to) {
  const lines = eventsOf(snapshot)
    .filter((event) => {
      const own = typeof event?.field === 'string' ? event.field.toLowerCase() : '';
      const start = Date.parse(event?.ts);
      const end = Date.parse(event?.end_ts ?? event?.ts);
      // The verdict against the limit already says what a threshold event says.
      return (!own || own === field) && !String(event?.type).startsWith('threshold')
        && Number.isFinite(start) && start < to && (Number.isFinite(end) ? end : start) >= from;
    })
    .map((event) => {
      const label = [event.label, event.message].find((text) => typeof text === 'string' && text.trim()) ?? 'Kejadian';
      const [before, after] = [event.context?.baseline, event.context?.current].map(formatMeasurement);
      return event.type === 'rapid_change' && before !== null && after !== null ? `${label}: dari ${before} menjadi ${after}` : label;
    });
  const unique = [...new Set(lines)];
  return unique.length > MAX_NOTES
    ? [...unique.slice(0, MAX_NOTES - 1), `${unique.length - MAX_NOTES + 1} kejadian lain`]
    : unique;
}

/**
 * The end of a live period that has not arrived: { from, to, late }, or null.
 * A logger reads every 2 minutes but sends once an hour, so this is normal
 * until the readings are older than a sending round takes (`late`).
 */
export function pendingSpan(snapshot) {
  const to = Date.parse(snapshot?.meta?.date_to);
  const generated = Date.parse(snapshot?.meta?.generated_at);
  if (!Number.isFinite(to) || !Number.isFinite(generated) || Math.abs(generated - to) > LIVE_SLACK_MS) return null;
  const summaries = Object.values(snapshot?.statistics ?? {}).filter((item) => Number.isFinite(Date.parse(item?.current_ts)));
  if (!summaries.length) return null;
  const from = Math.max(...summaries.map((item) => Date.parse(item.current_ts)));
  if (to - from <= 2 * stepOf(snapshot)) return null;
  return {
    from,
    to,
    late: summaries.some((item) => Date.parse(item.current_ts) === from && item.status_reason === 'stale_measurement'),
  };
}

/** The box at the pointer: when, how much, against which limit, and what happened. */
export function trendTooltip(snapshot, field, timestamp, { unit = '', decimals = 2 } = {}) {
  if (!Number.isFinite(timestamp)) return '';
  const zone = zoneOf(snapshot);
  const step = stepOf(snapshot);
  const end = timestamp + Math.max(step, 1);
  const point = pointsOf(snapshot, field).find((item) => Date.parse(item?.ts) === timestamp) ?? {};
  const value = finiteOrNull(point.value);
  const several = finiteOrNull(point.count) > 1;
  const low = finiteOrNull(point.min) ?? value;
  const high = finiteOrNull(point.max) ?? value;

  const [day, clock] = localParts(timestamp, zone);
  const until = several ? localParts(end, zone)[1] : '';
  const when = [`${day}, ${clock}${until ? `–${until}` : ''}`, zoneAbbr(zone, timestamp)].filter(Boolean).join(' ');
  const verdict = value === null ? null : limitVerdict({ low, high }, fieldLimits(snapshot, field));
  const spread = several
    ? `Rata-rata ${point.count} bacaan${low === high ? '' : ` (${formatDecimal(low, decimals)}–${formatDecimal(high, decimals)})`}`
    : '';
  const notes = notesAt(snapshot, field, timestamp, end);

  return [
    '<div class="w-44 whitespace-normal px-3 py-2.5 sm:w-60 sm:px-3.5 sm:py-3 font-sans text-[13px] leading-snug text-ink">',
    `<div class="text-xs text-muted">${escapeHtml(when)}</div>`,
    value === null
      ? '<div class="mt-1 text-[15px] font-semibold">Tidak ada bacaan</div>'
      : `<div class="mt-0.5 text-[22px] font-bold leading-tight tabular-nums">${escapeHtml(formatDecimal(value, decimals))}${unit ? ` <span class="text-[13px] font-medium text-muted">${escapeHtml(unit)}</span>` : ''}</div>`,
    spread ? `<div class="mt-0.5 text-xs text-muted">${escapeHtml(spread)}</div>` : '',
    verdict ? `<div class="mt-1.5 flex items-baseline gap-2"><span class="h-2 w-2 shrink-0 rounded-full" style="background:${TONES[verdict.tone]}"></span><span class="${verdict.tone === 'breach' ? 'font-semibold text-breach' : ''}">${escapeHtml(verdict.text)}</span></div>` : '',
    notes.length ? `<div class="mt-2 space-y-1 border-t border-line pt-2 text-xs">${notes.map((note) => `<div>${escapeHtml(note)}</div>`).join('')}</div>` : '',
    '</div>',
  ].join('');
}

/** Lowest, average and highest of the period, ready to print; [] without readings. */
export function periodFacts(snapshot, field, { decimals = 2 } = {}) {
  const stats = snapshot?.statistics?.[field] ?? {};
  const zone = zoneOf(snapshot);
  const points = pointsOf(snapshot, field);
  const oneDay = Date.parse(snapshot?.meta?.date_to) - Date.parse(snapshot?.meta?.date_from) <= 24 * 60 * 60 * 1000;
  // The moment is only worth naming when the value was reached once.
  const moment = (key) => {
    const hits = points.filter((point) => finiteOrNull(point?.[key]) !== null && point[key] === stats[key]);
    if (hits.length !== 1) return '';
    const [day, clock] = localParts(hits[0].ts, zone);
    return oneDay ? `pukul ${clock}` : `${day.split(' ').slice(0, 2).join(' ')} ${clock}`;
  };
  return [
    { key: 'min', label: 'Terendah', note: moment('min') },
    { key: 'avg', label: 'Rata-rata', note: '' },
    { key: 'max', label: 'Tertinggi', note: moment('max') },
  ].map(({ key, ...fact }) => ({ ...fact, value: formatDecimal(stats[key], decimals) }))
    .filter((fact) => fact.value !== null);
}

const LIMIT_LINES = [
  { key: 'danger_max', name: 'Baku mutu', line: '#C4512A', ink: TONES.breach },
  { key: 'warning_max', name: 'Peringatan', line: '#D9A441', ink: '#8A5F00' },
  { key: 'warning_min', name: 'Peringatan', line: '#D9A441', ink: '#8A5F00' },
  { key: 'danger_min', name: 'Baku mutu', line: '#C4512A', ink: TONES.breach },
];
const LABEL_GAP_PX = 14;
const PLOT_PX = 230;

const labelStyle = (color) => ({ color, background: 'transparent', fontSize: '11px', fontWeight: 600, fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif' });

/** Name lines at the right edge: outside the plot, or inside it on a phone. */
export function nameLines(lines, scale, inside = false) {
  const perPx = (scale.max - scale.min) / PLOT_PX;
  let floor = -Infinity;
  return [...lines].sort((a, b) => b.y - a.y).map(({ y, name, line, ink }) => {
    // Pixels from the top; close lines push the lower name down so none overlap.
    const at = (scale.max - y) / perPx;
    const placed = Math.max(at, floor + LABEL_GAP_PX);
    floor = placed;
    return {
      y,
      yAxisIndex: 0,
      borderColor: line,
      strokeDashArray: 4,
      label: {
        text: name,
        position: 'right',
        textAnchor: inside ? 'end' : 'start',
        offsetX: inside ? -4 : 8,
        offsetY: Math.round(placed - at) + (inside ? -1 : 7),
        borderWidth: 0,
        style: labelStyle(ink),
      },
    };
  });
}

/** The limits of a parameter as lines that carry their name and value. */
export function limitLines(snapshot, field, scale, inside = false) {
  const limits = fieldLimits(snapshot, field);
  const seen = new Set();
  const lines = LIMIT_LINES
    .map(({ key, name, ...look }) => ({ ...look, y: finiteOrNull(limits[key]), name }))
    .filter(({ y }) => y !== null)
    // A warning on the limit itself adds nothing.
    .sort((a, b) => (a.name === b.name ? 0 : a.name === 'Baku mutu' ? -1 : 1))
    .filter(({ y }) => !seen.has(y) && seen.add(y))
    .map((entry) => ({ ...entry, name: `${entry.name} ${formatMeasurement(entry.y)}` }));
  return nameLines(lines, scale, inside);
}

/** Shades the stretch that has not arrived yet; pendingNote() says what it is. */
export function pendingShade(snapshot) {
  const pending = pendingSpan(snapshot);
  if (!pending) return [];
  return [{
    id: 'pending',
    x: pending.from + stepOf(snapshot),
    x2: pending.to,
    fillColor: pending.late ? PENDING_FILL.late : PENDING_FILL.waiting,
    opacity: 0.6,
    borderColor: 'transparent',
  }];
}

/** The key to that shade: { color, text }, or null when everything has arrived. */
export function pendingNote(snapshot) {
  const pending = pendingSpan(snapshot);
  if (!pending) return null;
  const [day, clock] = localParts(pending.from, zoneOf(snapshot));
  const sameDay = day === localParts(pending.to, zoneOf(snapshot))[0];
  const since = sameDay ? clock : `${day.split(' ').slice(0, 2).join(' ')} ${clock}`;
  return pending.late
    ? { color: PENDING_FILL.late, text: `Logger belum mengirim data sejak ${since}` }
    : { color: PENDING_FILL.waiting, text: `Bacaan sesudah ${since} menunggu kiriman logger berikutnya` };
}

/** The look both charts share on the dashboard. */
export const TREND_LOOK = Object.freeze({
  chart: { fontFamily: 'Plus Jakarta Sans, system-ui, sans-serif', foreColor: MUTED },
  fill: { type: 'gradient', gradient: { shadeIntensity: 0, opacityFrom: 0.28, opacityTo: 0.03, stops: [0, 100] } },
  markers: { size: 0, strokeColors: '#ffffff', strokeWidth: 2, hover: { size: 5 } },
  grid: { borderColor: '#E8EFEF', strokeDashArray: 0 },
  xaxis: {
    // The box at the pointer already names the time.
    tooltip: { enabled: false },
    axisBorder: { color: HAIRLINE },
    axisTicks: { color: HAIRLINE },
    crosshairs: { stroke: { color: '#9DB0B3', width: 1, dashArray: 0 } },
  },
});
/**
 * Room around the plot: beside it for the names of the limits, except on a
 * phone, where they sit inside it. ApexCharts measures this before it applies
 * its own `responsive` options, so it has to be right from the start.
 */
export const trendGrid = (named, phone) => ({
  ...TREND_LOOK.grid,
  padding: { top: -14, left: phone ? 10 : 4, right: named && !phone ? 104 : 8 },
});
