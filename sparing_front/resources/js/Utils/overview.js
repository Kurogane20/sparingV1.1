// The Command Center in words: what needs a hand at which site, and the figures over all of them.
// The server sends facts (GET /overview); limits are judged with the dashboard's own rules.
import { completenessSegments } from './completeness.js';
import { FIELD_LABELS, isNearLimit, isOutsideLimit, localDateISO } from './dashboardStatus.js';
import { getSensorUnit, parseUTC } from './helpers.js';
import { localTimeText, sinceDuration } from './loggerDiagnosis.js';

// Silent for longer than this is known by now: such a site must not push today's problems down.
const GONE_AFTER_MS = 7 * 86400000;
export const COLUMNS = ['ph', 'tss', 'cod', 'nh3n', 'debit'];
export const GROUPS = [
  { key: 'act', label: 'Perlu ditangani', dot: 'bg-breach', text: 'text-breach' },
  { key: 'watch', label: 'Perlu diperhatikan', dot: 'bg-[#C98A1B]', text: 'text-[#8A5A00]' },
  { key: 'ok', label: 'Normal', dot: 'bg-ok', text: 'text-ok' },
  { key: 'gone', label: 'Lebih dari 7 hari tidak mengirim data', dot: 'bg-[#8FA0A3]', text: 'text-muted' },
];

const count = new Intl.NumberFormat('id-ID');
const limitFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const epoch = (value) => (value ? parseUTC(value).getTime() : NaN);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
export const unitOf = (field) => (field === 'ph' ? '' : getSensorUnit(field));

// ── One reading ─────────────────────────────────────────────────────

/** 'outside', 'near', 'inside', or null when it cannot be judged: an old reading, a doubtful sensor, no limit. */
export function readingLevel(sensor) {
  if (sensor?.state !== 'ok' || !sensor.rule || !isNumber(sensor.value)) return null;
  if (isOutsideLimit(sensor.value, sensor.rule)) return 'outside';
  return isNearLimit(sensor.value, sensor.rule) ? 'near' : 'inside';
}

/** The side of the limit a reading is past, or close to. */
function limitSide({ value, rule }, level) {
  const low = level === 'outside' ? rule.danger_min : rule.warning_min;
  const below = isNumber(low) && value < low;
  const limit = below ? rule.danger_min : rule.danger_max;
  return { below, limit: isNumber(limit) ? limit : null };
}

/** The few words under a reading. An old reading is only greyed: the row says why it is old. */
export function readingNote(sensor) {
  if (!sensor || sensor.state === 'not_installed') return 'tanpa sensor';
  if (sensor.state === 'problem') return 'periksa sensor';
  if (sensor.state === 'idle') return sensor.field === 'debit' && sensor.value === 0 ? 'tidak ada aliran' : 'tidak mengukur';
  const level = readingLevel(sensor);
  if (level !== 'outside' && level !== 'near') return '';
  const { below, limit } = limitSide(sensor, level);
  const word = level === 'near' ? 'mendekati' : below ? 'di bawah' : 'melewati';
  return `${word} batas${limit === null ? '' : `\u00a0${limitFormat.format(limit)}`}`;
}

// ── One site ────────────────────────────────────────────────────────

// Findings that already say why no data arrives.
const SILENCE_CODES = ['down', 'rejected', 'send_fail_mm'];

/**
 * What the readings in the row do not show themselves: the logger, silence, a doubtful sensor,
 * limits broken earlier today. The urgent first, each with the page that says more.
 */
export function siteReasons(site) {
  const pages = {
    logger: { path: '/loggers', query: { logger: site.uid } },
    alarm: { path: '/alarms', query: { status: 'all', site: site.uid, kind: 'compliance' } },
    dashboard: { path: '/dashboard', query: { site: site.uid } },
  };
  const reasons = [];
  const add = (level, text, to) => reasons.push({ level, text, to: pages[to] });
  const findings = site.logger?.findings ?? [];

  // The sensor findings of the logger are among the sensors below.
  for (const finding of findings.filter(({ code }) => code !== 'sensor')) {
    add(finding.severity === 'danger' ? 'act' : 'watch', finding.title.replace(/\.\s*$/, ''), 'logger');
  }
  if (site.silent && !findings.some(({ code }) => SILENCE_CODES.includes(code))) add('act', site.silent, 'logger');
  if (site.logger?.state === 'unknown') add('watch', 'Kondisi logger belum bisa ditentukan', 'logger');
  for (const sensor of site.sensors ?? []) {
    const label = FIELD_LABELS[sensor.field];
    if (sensor.state === 'problem') add('watch', `${label}: ${sensor.text[0].toLowerCase()}${sensor.text.slice(1)}`, 'dashboard');
    if (sensor.outside_today > 0) add('watch', `${label} di luar baku mutu pada ${count.format(sensor.outside_today)} bacaan hari ini`, 'alarm');
  }
  return reasons.sort((a, b) => (a.level === b.level ? 0 : a.level === 'act' ? -1 : 1));
}

function siteState(site, reasons) {
  const readings = (site.sensors ?? []).map(readingLevel);
  if (readings.includes('outside') || reasons.some(({ level }) => level === 'act')) return 'act';
  return readings.includes('near') || reasons.length ? 'watch' : 'ok';
}

function siteRow(site, now) {
  // The last sign of life; a site that never gave one counts from its registration.
  const signs = [site.last_data_at, site.logger?.last_heartbeat_at].map(epoch).filter(Number.isFinite);
  const lastSign = signs.length ? Math.max(...signs) : epoch(site.created_at);
  const reasons = siteReasons(site);
  const gone = site.logger?.state === 'down' && now - lastSign > GONE_AFTER_MS;
  return {
    ...site,
    reasons,
    state: gone ? 'gone' : siteState(site, reasons),
    lastSign,
    sending: Boolean(site.last_data_at) && !site.silent,
    fields: Object.fromEntries((site.sensors ?? []).map((sensor) => [sensor.field, sensor])),
    segments: completenessSegments(site.today),
  };
}

/** The table: groups with sites in them, worst first. Of those silent for days, the latest comes first. */
export function siteGroups(sites, now = Date.now()) {
  const rows = (sites ?? []).map((site) => siteRow(site, now)).sort((a, b) => a.name.localeCompare(b.name, 'id'));
  return GROUPS.map((group) => ({ ...group, rows: rows.filter((row) => row.state === group.key) }))
    .map((group) => (group.key === 'gone' ? { ...group, rows: group.rows.sort((a, b) => b.lastSign - a.lastSign) } : group))
    .filter((group) => group.rows.length);
}

/** The parameters at least one watched site measures; a column nobody fills is left out. */
export function shownFields(groups) {
  const rows = groups.filter(({ key }) => key !== 'gone').flatMap((group) => group.rows);
  return COLUMNS.filter((field) => rows.some((row) => row.fields[field] && row.fields[field].state !== 'not_installed'));
}

export function lostText(today) {
  if (!today) return '';
  const parts = [[today.missing, 'hilang'], [today.late, 'belum diterima'], [today.marked, 'kalibrasi/berhenti']];
  return parts.filter(([amount]) => amount > 0).map(([amount, word]) => `${count.format(amount)} ${word}`).join(', ');
}
export const pctText = (value) => (isNumber(value) ? `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value)}%` : '—');
export const goneFor = (row, now) => sinceDuration(new Date(row.lastSign).toISOString(), now);

/** The time of a moment on a site's clock; its date only when that is another day. */
export function clockText(ts, timeZone, now) {
  const text = localTimeText(ts, { timeZone, now });
  const sameDay = Number.isFinite(epoch(ts)) && localDateISO(timeZone, parseUTC(ts)) === localDateISO(timeZone, new Date(now));
  return sameDay ? text.split(' ').slice(2).join(' ') : text;
}

export function lastData(row, now) {
  if (!row.last_data_at) return { clock: 'Belum ada', ago: '' };
  const ago = sinceDuration(row.last_data_at, now);
  return { clock: clockText(row.last_data_at, row.timezone, now), ago: ago === 'baru saja' ? ago : `${ago} lalu` };
}

// ── All sites ───────────────────────────────────────────────────────

const names = (rows) => {
  const list = rows.map((row) => row.name);
  if (list.length > 3) return `${list.slice(0, 2).join(', ')} dan ${list.length - 2} lainnya`;
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} dan ${list.at(-1)}` : list[0];
};

export function bandSummary(groups) {
  const rowsOf = (key) => groups.find((group) => group.key === key)?.rows ?? [];
  const [act, watch, ok, gone] = GROUPS.map(({ key }) => rowsOf(key));
  const all = groups.flatMap((group) => group.rows);
  const sending = all.filter((row) => row.sending);
  const outside = all.map((row) => (row.sensors ?? []).reduce((sum, sensor) => sum + (sensor.outside_today ?? 0), 0));
  const received = all.reduce((sum, row) => sum + (row.today?.actual ?? 0), 0);

  const others = [
    act.length && watch.length ? `${watch.length} lokasi perlu diperhatikan` : '',
    gone.length ? `${gone.length} lokasi sudah lebih dari 7 hari tidak mengirim data` : '',
  ].filter(Boolean).join(' dan ');
  const urgent = act.length ? act : watch;
  let title = 'Tidak ada lokasi yang mengirim data';
  let tone = 'idle';
  if (urgent.length) {
    title = `${urgent.length} lokasi perlu ${act.length ? 'ditangani' : 'diperhatikan'}`;
    tone = act.length ? 'act' : 'watch';
  } else if (ok.length) {
    title = gone.length ? 'Lokasi yang mengirim data normal' : 'Semua lokasi normal';
    tone = 'ok';
  }
  const broken = outside.reduce((sum, value) => sum + value, 0);
  return {
    title,
    tone,
    detail: [urgent.length ? `${names(urgent)}.` : '', others ? `Selain itu, ${others}.` : ''].filter(Boolean).join(' '),
    sending: { value: sending.length, total: all.length },
    outside: { value: broken, sites: outside.filter((value) => value > 0).length },
    received,
    receivedText: `${count.format(received)} bacaan masuk hari ini`,
    outsideText: count.format(broken),
  };
}
