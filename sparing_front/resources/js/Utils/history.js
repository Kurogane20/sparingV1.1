// What the Riwayat Data page shows and how it says it: the view kept in the URL,
// the period on the site's own clock, the columns, and what each row says. Pure
// functions, shared by the table and the Excel file so both tell the same story.
import {
  FIELD_LABELS, errorCause, fieldFlagged, isOutsideLimit, localDateISO,
} from './dashboardStatus.js';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { getSensorName, getSensorUnit, parseUTC, zoneAbbr } from './helpers.js';
import { durationText } from './loggerDiagnosis.js';

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export const DEFAULT_ZONE = 'Asia/Jakarta';

// ── The page's view, kept in the URL ────────────────────────────────

export const PERIODS = [
  { key: 'today', label: 'Hari ini' },
  { key: '7d', label: '7 hari' },
  { key: '30d', label: '30 hari' },
  { key: 'custom', label: 'Pilih tanggal' },
];
export const INTERVALS = [
  { key: 'raw', label: 'Setiap bacaan' },
  { key: 'hourly', label: 'Rata-rata per jam' },
  { key: 'daily', label: 'Rata-rata per hari' },
];
const KIND_TABS = [
  { key: '', label: { raw: 'Semua bacaan', hourly: 'Semua jam', daily: 'Semua hari' } },
  { key: 'breach', label: { raw: 'Di luar baku mutu', hourly: 'Di luar baku mutu', daily: 'Di luar baku mutu' } },
  // An average holds neither: doubtful values and calibration are left out of it.
  { key: 'flagged', label: { raw: 'Diragukan' } },
  { key: 'status', label: { raw: 'Kalibrasi, berhenti, rusak' } },
];
export const kindTabs = (interval) => KIND_TABS
  .filter((tab) => tab.label[interval])
  .map((tab) => ({ key: tab.key, label: tab.label[interval] }));

const validDate = (value) => {
  const ms = /^20\d{2}-\d{2}-\d{2}$/.test(value) ? dayMs(value) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value; // not 2026-02-31
};
export const isRange = (from, to) => validDate(from) && validDate(to) && from <= to;

export function parseView(query = {}) {
  const word = (value) => (typeof value === 'string' ? value : '');
  const oneOf = (value, list, fallback) => (list.some((item) => item.key === word(value)) ? word(value) : fallback);
  const interval = oneOf(query.view, INTERVALS, 'raw');
  const [from, to] = [word(query.from), word(query.to)];
  let period = oneOf(query.period, PERIODS, '7d');
  if (period === 'custom' && !isRange(from, to)) period = '7d';
  return {
    site: word(query.site),
    period,
    from: period === 'custom' ? from : '',
    to: period === 'custom' ? to : '',
    interval,
    only: oneOf(query.only, kindTabs(interval), ''),
    cols: word(query.cols).split(',').filter((field) => COLUMN_ORDER.includes(field)),
    page: /^[1-9]\d{0,6}$/.test(word(query.page)) ? Number(query.page) : 1,
  };
}

/** The shortest query that opens the same view: defaults are left out. */
export function viewQuery(view) {
  const query = {};
  if (view.site) query.site = view.site;
  if (view.period !== '7d') query.period = view.period;
  if (view.period === 'custom') Object.assign(query, { from: view.from, to: view.to });
  if (view.interval !== 'raw') query.view = view.interval;
  if (view.only) query.only = view.only;
  if (view.cols.length) query.cols = view.cols.join(',');
  if (view.page > 1) query.page = String(view.page);
  return query;
}

// ── Period: whole calendar days on the site's clock ─────────────────

const dayMs = (date) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date, days) => new Date(dayMs(date) + days * DAY).toISOString().slice(0, 10);
export const dayCount = ({ from, to }) => Math.round((dayMs(to) - dayMs(from)) / DAY) + 1;

/** First and last calendar day (inclusive) of the view, today included. */
export function periodDates(view, timeZone = DEFAULT_ZONE, now = Date.now()) {
  if (view.period === 'custom') return { from: view.from, to: view.to };
  const today = localDateISO(timeZone, new Date(now));
  return { from: addDays(today, -({ today: 0, '30d': 29 }[view.period] ?? 6)), to: today };
}

/** The same days as UTC instants: 00:00 of the first to 00:00 after the last. */
export function periodBounds({ from, to }, timeZone = DEFAULT_ZONE) {
  const midnight = (date) => new Date(dayMs(date) - timezoneOffsetMs(dayMs(date), timeZone)).toISOString();
  return { date_from: midnight(from), date_to: midnight(addDays(to, 1)) };
}

/** "24 Des 2026", "18–24 Des 2026", "28 Nov – 4 Des 2026". */
export function periodText({ from, to }) {
  const [a, b] = [from, to].map((date) => {
    const [year, month, day] = date.split('-').map(Number);
    return { year, day, month: MONTHS[month - 1] };
  });
  const end = `${b.day} ${b.month} ${b.year}`;
  if (from === to) return end;
  if (a.year !== b.year) return `${a.day} ${a.month} ${a.year} – ${end}`;
  return a.month === b.month ? `${a.day}–${end}` : `${a.day} ${a.month} – ${end}`;
}

export function dataParams(view, { site, timeZone, perPage, now }) {
  const params = {
    site_uid: site, ...periodBounds(periodDates(view, timeZone, now), timeZone),
    interval: view.interval, order: 'desc', page: view.page, per_page: perPage,
  };
  if (view.only) params.only = view.only;
  return params;
}

// ── Columns ─────────────────────────────────────────────────────────

const COLUMN_ORDER = [
  'ph', 'tss', 'cod', 'nh3n', 'debit', 'temp', 'rh', 'wind_speed_kmh', 'wind_deg', 'noise',
  'pm25', 'pm10', 'so2', 'no2', 'co', 'o3', 'tvoc', 'voltage', 'current',
];
// Zero is a real reading here; elsewhere a constant 0 is a sensor that is not fitted.
const ZERO_IS_A_READING = ['ph', 'tss', 'debit'];

export const columnLabel = (field) => FIELD_LABELS[field] ?? getSensorName(field);
export const columnUnit = (field) => (field === 'ph' ? '' : getSensorUnit(field));

/** Which fields have readings at all, from the rows at hand when the API gave no summary. */
export function fieldsOf(rows) {
  const fields = {};
  for (const field of COLUMN_ORDER) {
    const values = (rows ?? []).map((row) => row[field]).filter((value) => value != null);
    if (values.length) fields[field] = { rows: values.length, zeros: values.filter((value) => value === 0).length };
  }
  return fields;
}

/** The columns a site can show, the ones shown unless chosen, and why one is left out. */
export function columnChoices(fields = {}) {
  return COLUMN_ORDER.filter((field) => fields[field]?.rows > 0).map((field) => {
    const onlyZeros = fields[field].zeros >= fields[field].rows && !ZERO_IS_A_READING.includes(field);
    return { field, label: columnLabel(field), shown: !onlyZeros, note: onlyZeros ? 'selalu 0' : '' };
  });
}

export function shownColumns(choices, chosen = []) {
  const picked = choices.filter((choice) => chosen.includes(choice.field));
  return (picked.length ? picked : choices.filter((choice) => choice.shown)).map((choice) => choice.field);
}

const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const fixed = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
export const activeRules = (rules) => Object.fromEntries(
  (rules ?? []).filter((rule) => rule?.is_active !== false).map((rule) => [rule.field, rule]),
);

/** "batas 200", "batas 6–9", "min. 2", or '' without a limit. */
export function limitText(rule) {
  const [min, max] = [finite(rule?.danger_min), finite(rule?.danger_max)];
  if (min !== null && max !== null) return `batas ${decimal.format(min)}–${decimal.format(max)}`;
  if (max !== null) return `batas ${decimal.format(max)}`;
  return min !== null ? `min. ${decimal.format(min)}` : '';
}

export function valueText(value) {
  const number = finite(value);
  if (number === null) return '—';
  return fixed.format(Number(number.toFixed(2)) === 0 ? 0 : number); // never "-0,00"
}

// ── What a row says ─────────────────────────────────────────────────

const OP_STATUS = { '-1': 'Berhenti', '-2': 'Kalibrasi', '-3': 'Rusak' };
export const isMeasured = (row) => row.op_status == null;

/** '' inside the limits, 'breach', 'doubt' (not judged), 'off' (not a measurement), 'empty'. */
export function cellTone(row, field, rules) {
  if (finite(row[field]) === null) return 'empty';
  if (!isMeasured(row)) return 'off';
  if (fieldFlagged(row, field)) return 'doubt';
  return isOutsideLimit(row[field], rules[field]) ? 'breach' : '';
}

function joinNames(fields) {
  const names = fields.map(columnLabel);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} dan ${names.at(-1)}` : names[0] ?? '';
}

// The sensor was read in all these cases; what is in doubt is the value.
const CAUSE_TEXT = {
  still: (name) => `Nilai ${name} tidak berubah`,
  implausible: (name) => `Nilai ${name} tidak wajar`,
  no_flow: () => 'Tidak ada aliran',
};

/** The Keterangan column: everything colour says, in words. All fields count, also
 *  hidden ones: a row listed under "Di luar baku mutu" must say why. */
export function rowNotes(row, rules, interval = 'raw') {
  if (!isMeasured(row)) return [{ tone: 'off', text: OP_STATUS[String(row.op_status)] ?? `Kode ${row.op_status}` }];
  const having = (tone) => COLUMN_ORDER.filter((field) => cellTone(row, field, rules) === tone);
  const notes = [];
  const breached = having('breach');
  if (breached.length) {
    notes.push({ tone: 'breach', text: `${interval === 'raw' ? '' : 'Rata-rata '}${joinNames(breached)} di luar baku mutu` });
  }
  if (row.quality_flag) {
    const named = typeof row.quality_fields === 'string'
      ? COLUMN_ORDER.filter((field) => row.quality_fields.split(',').includes(field)) : [];
    const cause = named.length === 1 ? errorCause(row, named[0]) : '';
    if (cause) {
      notes.push({ tone: 'doubt', text: CAUSE_TEXT[cause](joinNames(named)) });
    } else {
      notes.push({ tone: 'doubt', text: named.length ? `${joinNames(named)} diragukan` : 'Semua nilai diragukan' });
    }
  }
  return notes;
}

// ── Rows of the table ───────────────────────────────────────────────

const longDay = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const STEP = { hourly: HOUR, daily: DAY };

const median = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;

/** "Tidak ada data selama …" between two neighbours, or ''. */
function gapText(ms, interval, usual) {
  const step = STEP[interval];
  if (step) return ms > step * 1.5 ? `Tidak ada data selama ${durationText((ms - step) / MINUTE)}` : '';
  return ms > Math.max(10 * MINUTE, usual * 3) ? `Tidak ada data selama ${durationText(ms / MINUTE)}` : '';
}

/**
 * Newest-first rows as table lines: a heading per local day, a line where data is
 * missing (`gaps`; off when only some kinds of rows are listed), and the readings.
 */
export function tableLines(rows, { interval = 'raw', timeZone = DEFAULT_ZONE, rules = {}, gaps = true, now = Date.now() } = {}) {
  const times = rows.map((row) => parseUTC(row.ts).getTime());
  // One offset per page: Indonesian zones have no daylight saving.
  const offset = timezoneOffsetMs(times[0] ?? now, timeZone);
  const usual = median(times.slice(1).map((time, i) => times[i] - time));
  const lines = [];
  let day = null;
  rows.forEach((row, i) => {
    const local = new Date(times[i] + offset);
    const date = local.toISOString().slice(0, 10);
    const gap = gaps && i ? gapText(times[i - 1] - times[i], interval, usual) : '';
    if (gap) lines.push({ type: 'gap', key: `gap-${row.ts}`, text: gap });
    if (interval !== 'daily' && date !== day) lines.push({ type: 'day', key: `day-${date}`, text: longDay.format(local) });
    day = date;
    const notes = rowNotes(row, rules, interval);
    const step = STEP[interval];
    if (step && now >= times[i] && now < times[i] + step) {
      notes.push({ tone: 'off', text: interval === 'daily' ? 'Hari ini belum selesai' : 'Jam ini belum selesai' });
    }
    lines.push({
      type: 'row', key: `row-${row.id ?? row.ts}`, row, notes,
      time: interval === 'daily' ? shortDay.format(local) : local.toISOString().slice(11, 16),
    });
  });
  return lines;
}

export const zoneName = (timeZone, at) => zoneAbbr(timeZone, at) || timeZone;
