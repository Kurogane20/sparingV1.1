// What an alarm row says, for the Alarm page, the bell and the dashboard's
// follow-up form. Pure functions, so every wording is testable without a browser.
import { FIELD_LABELS as SENSOR_LABELS } from './dashboardStatus.js';
import { getSensorUnit, parseUTC } from './helpers.js';
import { localTimeText, loggerAlertTitle, sinceDuration } from './loggerDiagnosis.js';

const FIELD_LABELS = { ...SENSOR_LABELS, noise: 'Kebisingan', pm25: 'PM2.5', pm10: 'PM10' };
const OFFLINE_FIELD = 'device_offline';
const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export const fieldLabel = (field) => FIELD_LABELS[field] ?? String(field ?? '').toUpperCase();

// ── What it is about ────────────────────────────────────────────────

export const ALARM_KINDS = [
  { key: 'compliance', label: 'Baku mutu' },
  { key: 'data_quality', label: 'Kualitas data' },
  { key: 'device', label: 'Logger & perangkat' },
];
// Same split as the API's `kind`: an offline site is a device matter although
// its row is stored with category "compliance".
export function alarmKind(alert) {
  if (alert?.category === 'logger' || alert?.field === OFFLINE_FIELD) return 'device';
  return alert?.category === 'data_quality' ? 'data_quality' : 'compliance';
}
export const kindLabel = (alert) => ALARM_KINDS.find((kind) => kind.key === alarmKind(alert)).label;

const ANOMALY_TITLES = {
  implausible: (label) => `Nilai ${label} tidak wajar`,
  flatline: (label) => `Nilai ${label} tidak berubah`,
  spike: (label) => `Lonjakan ${label}`,
  drift: (label) => `Drift kalibrasi ${label}`,
};

export function alarmTitle(alert) {
  if (alert?.category === 'logger') return loggerAlertTitle(alert);
  if (alert?.field === OFFLINE_FIELD) return 'Data berhenti masuk';
  const label = fieldLabel(alert?.field);
  if (alert?.category === 'data_quality') {
    return ANOMALY_TITLES[alert.anomaly_type]?.(label) ?? `Kualitas data ${label} diragukan`;
  }
  // "warning" is the early threshold: the limit itself has not been passed.
  if (alert?.threshold_type !== 'danger') return `${label} mendekati baku mutu`;
  return alert.field === 'ph' ? `${label} di luar baku mutu` : `${label} melampaui baku mutu`;
}

// ── Numbers ─────────────────────────────────────────────────────────

function withUnit(text, field) {
  const unit = field === 'ph' ? '' : getSensorUnit(field);
  return unit ? `${text} ${unit}` : text;
}

const withStop = (text) => (text ? text.trim().replace(/[.\s]*$/, '.') : '');

/** One sentence with the facts: the reading, or what the server noted. */
export function alarmSentence(alert) {
  if (alert?.category === 'logger') return withStop(alert.detail);
  if (alert?.field === OFFLINE_FIELD) return 'Server tidak menerima data baru dari lokasi ini.';
  if (alert?.category === 'data_quality' && alert.detail) {
    // The server writes the raw field name and decimal points ("ph 14.2 di luar …").
    return withStop(alert.detail
      .replace(new RegExp(`\\b${alert.field}\\b`, 'g'), fieldLabel(alert.field))
      .replace(/(\d)\.(\d)/g, '$1,$2'));
  }
  const value = finite(alert?.value);
  return value === null ? '' : `Terukur ${withUnit(decimal.format(value), alert.field)}.`;
}

function rangeText(min, max, field) {
  if (min !== null && max !== null) return withUnit(`${decimal.format(min)}–${decimal.format(max)}`, field);
  if (max !== null) return withUnit(`maks. ${decimal.format(max)}`, field);
  return min !== null ? withUnit(`min. ${decimal.format(min)}`, field) : '';
}

/** The site's limits today: the rule may have changed since the alarm was raised. */
export function limitSentence(alert, rule) {
  if (!rule || alarmKind(alert) !== 'compliance') return '';
  const limit = rangeText(finite(rule.danger_min), finite(rule.danger_max), alert.field);
  const early = rangeText(finite(rule.warning_min), finite(rule.warning_max), alert.field);
  if (alert.threshold_type === 'danger' || !early) return limit ? `Baku mutu saat ini ${limit}.` : '';
  return `Batas waspada saat ini ${early}${limit ? `, baku mutu ${limit}` : ''}.`;
}

// ── State ───────────────────────────────────────────────────────────

const LEVELS = {
  danger: { label: 'Bahaya', dot: 'bg-breach', text: 'text-breach', box: 'border-[#EFC9B9] bg-[#FBEEE8]' },
  warning: { label: 'Waspada', dot: 'bg-[#C98A1B]', text: 'text-[#8A5A00]', box: 'border-amber-200 bg-amber-50' },
};
const RESOLVED = { label: 'Selesai', dot: 'bg-ok', text: 'text-ok', box: 'border-line bg-[#F3F7F7]' };

export const levelLabel = (alert) => (LEVELS[alert?.threshold_type] ?? LEVELS.warning).label;
/** Colours and leading word: an ended alarm is green whatever its level was. */
export function alarmMeta(alert) {
  return alert?.status === 'resolved' ? RESOLVED : LEVELS[alert?.threshold_type] ?? LEVELS.warning;
}

/** How long it has lasted, or lasted in all once resolved. */
export function alarmDuration(alert, now = Date.now()) {
  if (alert?.status !== 'resolved') return sinceDuration(alert?.triggered_at, now);
  const end = parseUTC(alert.resolved_at).getTime();
  if (!Number.isFinite(end)) return '';
  const text = sinceDuration(alert.triggered_at, end);
  return text === 'baru saja' ? 'kurang dari 1 menit' : text;
}

export function alarmStatusText(alert, now = Date.now()) {
  const duration = alarmDuration(alert, now);
  const { label } = alarmMeta(alert);
  if (!duration) return label;
  return alert.status === 'resolved' ? `${label} · berlangsung ${duration}` : `${label} · ${duration}`;
}

export const alarmTimeOptions = (alert, now = Date.now()) => ({ timeZone: alert?.site_timezone || 'Asia/Jakarta', now });

/** Who has it, or when it ended. */
export function handlingText(alert, now = Date.now()) {
  if (alert?.status === 'resolved') {
    return alert.resolved_at ? `Selesai ${localTimeText(alert.resolved_at, alarmTimeOptions(alert, now))}` : 'Selesai';
  }
  if (alert?.status === 'acknowledged') {
    return alert.followup_by_name ? `Ditindaklanjuti ${alert.followup_by_name}` : 'Dalam tindak lanjut';
  }
  return 'Belum ditindaklanjuti';
}

/** Open alarms on one page, danger first. */
export function groupByLevel(rows) {
  const isDanger = (row) => row.threshold_type === 'danger';
  return [
    { key: 'danger', label: LEVELS.danger.label, rows: (rows ?? []).filter(isDanger) },
    { key: 'warning', label: LEVELS.warning.label, rows: (rows ?? []).filter((row) => !isDanger(row)) },
  ].filter((group) => group.rows.length);
}

export const alarmRowId = (id) => `alarm-row-${id}`;

// ── The page's view, kept in the URL ────────────────────────────────

export const STATUS_TABS = [
  { key: 'active', label: 'Belum ditindaklanjuti' },
  { key: 'acknowledged', label: 'Dalam tindak lanjut' },
  { key: 'resolved', label: 'Selesai' },
  { key: 'all', label: 'Semua' },
];
export const isOpenTab = (status) => status === 'active' || status === 'acknowledged';

export function parseView(query = {}) {
  const word = (value) => (typeof value === 'string' ? value : '');
  const number = (value) => (/^[1-9]\d{0,9}$/.test(word(value)) ? Number(value) : null);
  const oneOf = (value, keys, fallback) => (keys.includes(word(value)) ? value : fallback);
  return {
    status: oneOf(query.status, STATUS_TABS.map((tab) => tab.key), 'active'),
    site: word(query.site),
    kind: oneOf(query.kind, ALARM_KINDS.map((kind) => kind.key), ''),
    level: oneOf(query.level, Object.keys(LEVELS), ''),
    page: number(query.page) ?? 1,
    alarm: number(query.alarm),
  };
}

/** The shortest query that opens the same view: defaults are left out. */
export function viewQuery(view) {
  const query = {};
  if (view.status !== 'active') query.status = view.status;
  for (const key of ['site', 'kind', 'level']) if (view[key]) query[key] = view[key];
  if (view.page > 1) query.page = String(view.page);
  if (view.alarm) query.alarm = String(view.alarm);
  return query;
}

export function listParams(view, perPage) {
  const params = {
    page: view.page,
    per_page: perPage,
    status: view.status, // "all" too: without it the API lists only active alarms
    sort: isOpenTab(view.status) ? 'severity' : 'newest',
  };
  if (view.site) params.site_uid = view.site;
  if (view.kind) params.kind = view.kind;
  if (view.level) params.threshold_type = view.level;
  return params;
}

// ── Badges (sidebar, bell) follow a change made on a page at once ───

const CHANGED = 'sparing:alarms-changed';
export const notifyAlarmsChanged = () => window.dispatchEvent(new Event(CHANGED));
export function onAlarmsChanged(callback) {
  window.addEventListener(CHANGED, callback);
  return () => window.removeEventListener(CHANGED, callback);
}
