// What the Analisis page says about one site and one period: the view kept in the
// URL, the figures per hour, day and hour of the day, and the sentences beside
// them. Pure functions, shared by the page, the Excel file and the PDF.
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import {
  columnChoices, columnLabel, columnUnit, dayCount, parseView as historyView, periodBounds, valueText,
  viewQuery as historyQuery,
} from './history.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
export const MAX_DAYS = 92;   // the API's maximum

// ── The page's view, kept in the URL ────────────────────────────────

export function parseView(query = {}) {
  const { site, period, from, to } = historyView(query);
  const param = typeof query.param === 'string' && /^[a-z0-9_]{2,20}$/.test(query.param) ? query.param : '';
  return period === 'custom' && dayCount({ from, to }) > MAX_DAYS
    ? { site, period: '7d', from: '', to: '', param } : { site, period, from, to, param };
}

export const viewQuery = ({ param, ...view }) => ({
  ...historyQuery({ ...view, interval: 'raw', only: '', cols: [], page: 1 }), ...(param ? { param } : {}),
});

// ── Parameters ──────────────────────────────────────────────────────

/** The site's parameters in the usual order; a sensor that only ever sends 0 is not fitted. */
export function parameters(analysis) {
  const fields = Object.fromEntries(Object.entries(analysis?.fields ?? {})
    .map(([field, figure]) => [field, { rows: figure.count + figure.doubtful, zeros: figure.zeros }]));
  const choices = columnChoices(fields);
  return {
    shown: choices.filter((choice) => choice.shown).map((choice) => choice.field),
    unfitted: choices.filter((choice) => !choice.shown).map((choice) => choice.field),
  };
}

const share = (part, whole) => (whole > 0 ? part / whole : 0);

/** The parameter asked for, else the one most often outside its limit, else the first. */
export function chosenParameter(analysis, shown, asked) {
  if (shown.includes(asked)) return asked;
  const breaches = (field) => share(analysis.fields[field].breach, analysis.fields[field].count);
  return shown.reduce((worst, field) => (breaches(field) > breaches(worst) ? field : worst), shown[0] ?? '');
}

export const hasLimit = (figure) => figure?.limit_min != null || figure?.limit_max != null;
export const asRule = (figure) => ({ danger_min: figure?.limit_min, danger_max: figure?.limit_max });

// ── Figures per step of the period ──────────────────────────────────

const shortDay = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const clock = (hour) => `${String(hour).padStart(2, '0')}:00`;
const hourSpan = (hour) => `${clock(hour)}–${clock((hour + 1) % 24)}`;

const emptyCell = () => ({ sum: 0, avg: null, min: null, max: null, count: 0, breach: 0, filled: 0, received: 0, volume: null });

function addHour(cell, hour, field) {
  cell.received += hour.received;
  if (hour.volume != null) cell.volume = (cell.volume ?? 0) + hour.volume;
  if (!hour[field]) return;
  const [avg, min, max, count, breach] = hour[field];
  cell.filled += 1;   // hours that hold a trusted value
  cell.sum += avg * count;
  cell.count += count;
  cell.breach += breach;
  cell.avg = cell.sum / cell.count;
  cell.min = cell.min === null ? min : Math.min(cell.min, min);
  cell.max = cell.max === null ? max : Math.max(cell.max, max);
}

/**
 * One cell per 'hour' or 'day' of the period on the site's clock, also where there
 * is no data: figures of `field`, readings received and due, and its label.
 */
export function periodCells(analysis, field, { dates, timeZone, step }) {
  const bounds = periodBounds(dates, timeZone);
  const start = Date.parse(bounds.date_from);
  const size = step === 'day' ? DAY : HOUR;
  const offset = timezoneOffsetMs(start, timeZone);
  const [due, until] = [analysis.due_from, analysis.date_to].map((ts) => parseUTC(ts).getTime());
  const cells = Array.from({ length: Math.round((Date.parse(bounds.date_to) - start) / size) }, (_, i) => {
    const from = start + i * size;
    const local = new Date(from + offset);
    const day = shortDay.format(local);
    return {
      ...emptyCell(),
      key: from,
      date: local.toISOString().slice(0, 10),
      hour: local.getUTCHours(),
      hours: hourSpan(local.getUTCHours()),
      day: dayMonth.format(local),
      short: weekday.format(local),
      label: step === 'day' ? day : `${day}, ${hourSpan(local.getUTCHours())}`,
      future: from >= until,
      running: from < until && from + size > until,
      expected: Math.max(0, Math.min(from + size, until) - Math.max(from, due)) / HOUR * analysis.expected_per_hour,
    };
  });
  for (const hour of analysis.hours) {
    const cell = cells[Math.floor((parseUTC(hour.ts).getTime() - start) / size)];
    if (cell) addHour(cell, hour, field);
  }
  return cells;
}

/** The same figures per hour of the day: how a usual day runs. */
export function dayPattern(analysis, field, timeZone) {
  const cells = Array.from({ length: 24 }, (_, hour) => ({ ...emptyCell(), key: hour, label: `Pukul ${hourSpan(hour)}`, hour }));
  const offset = timezoneOffsetMs(parseUTC(analysis.date_from).getTime(), timeZone);
  for (const hour of analysis.hours) addHour(cells[new Date(parseUTC(hour.ts).getTime() + offset).getUTCHours()], hour, field);
  return cells;
}

/** What a cell of the strip shows: 'future', 'none' (no data), 'data' (no limit to
 *  judge by), 'fine', or how much was outside the limit: 'some', 'many', 'most'. */
export function cellLevel(cell, judged = true) {
  if (cell.future) return 'future';
  if (!cell.count) return 'none';
  if (!judged) return 'data';
  if (!cell.breach) return 'fine';
  const outside = cell.breach / cell.count;
  return outside < 0.1 ? 'some' : (outside < 0.5 ? 'many' : 'most');
}

/** Labels under a chart: per day, or per three hours when it shows a single day. */
export function axisTicks(cells) {
  if (cells.length && cells[0].date === undefined) return cells.filter((cell) => cell.hour % 3 === 0).map((cell) => ({ at: cell.hour, text: clock(cell.hour) }));
  const oneDay = cells.every((cell) => cell.date === cells[0].date);
  return cells.flatMap((cell, at) => {
    if (oneDay && cells.length > 1) return cell.hour % 3 === 0 ? [{ at, text: clock(cell.hour) }] : [];
    return at === 0 || cells[at - 1].date !== cell.date ? [{ at, text: cell.day }] : [];
  });
}

// ── Sentences ───────────────────────────────────────────────────────

const whole = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const oneDigit = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
export const countText = (value) => whole.format(value);
/** Cubic metres or kilograms: decimals only while they matter. */
export const amountText = (value) => (value >= 100 ? countText(value) : valueText(value));
export const withUnit = (value, field) => [valueText(value), value == null ? '' : columnUnit(field)].filter(Boolean).join(' ');

/** A part in percent that never claims "0%" or "100%" while that is not quite so. */
export function percentText(part, all) {
  if (!(all > 0)) return '—';
  const percent = Math.min(100, (part / all) * 100);
  if (percent > 0 && percent < 0.1) return 'kurang dari 0,1%';
  if (percent < 100 && percent > 99.9) return 'lebih dari 99,9%';
  return `${oneDigit.format(percent)}%`;
}

const join = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} dan ${words.at(-1)}` : words[0] ?? '');

export function receivedText(analysis) {
  const received = `${countText(analysis.received)} bacaan diterima`;
  return analysis.expected > 0 ? `${received}, ${percentText(analysis.received, analysis.expected)} dari yang seharusnya.` : `${received}.`;
}

export const unfittedText = (fields) => (fields.length ? `${join(fields.map(columnLabel))} selalu 0, jadi tidak ditampilkan.` : '');

/** How the parameter did against its limit, and on which days it did not. */
export function verdictText(figure, field, days) {
  const name = columnLabel(field);
  if (!figure?.count) return `Tidak ada bacaan ${name} yang bisa dinilai pada periode ini.`;
  if (!hasLimit(figure)) return `Lokasi ini belum punya baku mutu yang aktif untuk ${name}.`;
  if (!figure.breach) return `Semua ${countText(figure.count)} bacaan berada di dalam baku mutu.`;
  const outside = `${countText(figure.breach)} dari ${countText(figure.count)} bacaan (${percentText(figure.breach, figure.count)}) di luar baku mutu`;
  const on = days.filter((day) => day.breach);
  if (days.length <= 1) return `${outside}.`;
  return on.length <= 3 ? `${outside}, pada ${join(on.map((day) => day.day))}.`
    : `${outside}, pada ${on.length} dari ${days.filter((day) => day.count).length} hari.`;
}

/** Against the same stretch before; '' when that holds too little to compare with. */
export function changeText(figure, field, dates, period) {
  const before = figure?.before;
  if (!figure?.count || !before || before.avg == null || before.count < figure.count / 2) return '';
  const days = dayCount(dates);
  const than = period === 'today' ? 'kemarin pada jam yang sama' : (days === 1 ? 'hari sebelumnya' : `${days} hari sebelumnya`);
  const change = figure.avg - before.avg;
  // pH is a scale, not an amount: a percentage of it says nothing.
  if (field === 'ph') {
    return Math.abs(change) < 0.05 ? `Hampir sama dengan ${than}` : `${change > 0 ? 'Naik' : 'Turun'} ${valueText(Math.abs(change))} dari ${than}`;
  }
  if (!before.avg) return '';
  const percent = Math.abs(change / before.avg) * 100;
  return percent < 1 ? `Hampir sama dengan ${than}` : `${change > 0 ? 'Naik' : 'Turun'} ${whole.format(percent)}% dari ${than}`;
}

/** When in the day the average is highest and lowest and the limit is broken most;
 *  '' with too few hours to say. */
export function patternText(cells, field) {
  const filled = cells.filter((cell) => cell.count);
  if (filled.length < 12) return '';
  const high = filled.reduce((best, cell) => (cell.avg > best.avg ? cell : best));
  const low = filled.reduce((best, cell) => (cell.avg < best.avg ? cell : best));
  const middle = Math.abs(high.avg + low.avg) / 2;
  const worst = filled.reduce((most, cell) => (cell.breach > most.breach ? cell : most));
  return [
    high.avg - low.avg < middle * (field === 'ph' ? 0.01 : 0.05) ? 'Rata-ratanya hampir sama sepanjang hari.'
      : `Rata-rata tertinggi pukul ${hourSpan(high.hour)} (${withUnit(high.avg, field)}), terendah pukul ${hourSpan(low.hour)} (${withUnit(low.avg, field)}).`,
    worst.breach ? `Di luar baku mutu paling banyak pukul ${hourSpan(worst.hour)}: ${countText(worst.breach)} bacaan.` : '',
  ].filter(Boolean).join(' ');
}

/** "19 Des 2026, 05:48" on the site's clock. */
export function momentText(ts, timeZone) {
  if (!ts) return '';
  const at = parseUTC(ts).getTime();
  const local = new Date(at + timezoneOffsetMs(at, timeZone));
  return `${dayMonth.format(local)} ${local.getUTCFullYear()}, ${local.toISOString().slice(11, 16)}`;
}
