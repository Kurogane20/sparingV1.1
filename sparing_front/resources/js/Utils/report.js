// What the Laporan page says about one site and one month, or a range of days: the
// view kept in the URL, the verdict per day, volumes and loads, and the sentences.
// Pure functions, shared by the page, the Excel file and the PDF.
//
// A day is judged the way Permen LHK P.93/2018 (Pasal 7, Lampiran IV) counts it: its
// average against the limit, and only when at least 20 of its hours hold data.
import {
  amountText, asRule, countText, hasLimit, parameters, percentText, periodCells, unfittedText,
} from './analytics.js';
import { isOutsideLimit, localDateISO } from './dashboardStatus.js';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import {
  columnLabel, columnUnit, dayCount, isRange, periodBounds, periodText, valueText,
} from './history.js';
import { durationText } from './loggerDiagnosis.js';

export const MIN_HOURS = 20;
export const MAX_DAYS = 92;   // the API's maximum
const MONTH_CHOICES = 24;
const MINUTES_PER_DAY = 1440;

// ── The page's view, kept in the URL ────────────────────────────────

const isMonth = (value) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);

export function parseView(query = {}) {
  const word = (value) => (typeof value === 'string' ? value : '');
  const [month, from, to] = [word(query.month), word(query.from), word(query.to)];
  const range = isRange(from, to) && dayCount({ from, to }) <= MAX_DAYS;
  return {
    site: word(query.site), month: !range && isMonth(month) ? month : '', from: range ? from : '', to: range ? to : '',
  };
}

export const viewQuery = (view) => Object.fromEntries(Object.entries(view).filter(([, value]) => value));

// ── Period ──────────────────────────────────────────────────────────

const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthStart = (month, shift = 0) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + shift, 1));
export const shiftMonth = (month, shift) => monthStart(month, shift).toISOString().slice(0, 7);
export const monthDates = (month) => ({
  from: `${month}-01`, to: new Date(monthStart(month, 1).getTime() - 1).toISOString().slice(0, 10),
});
export const wholeMonth = ({ from, to }) => {
  const month = from.slice(0, 7);
  return monthDates(month).from === from && monthDates(month).to === to ? month : '';
};

/** The days of the view; without a choice the month that is running at the site. */
export const viewDates = (view, timeZone, now = Date.now()) => (
  view.from ? { from: view.from, to: view.to } : monthDates(view.month || localDateISO(timeZone, new Date(now)).slice(0, 7)));

/** The months to choose from, newest first; an older one stays on the list while it is shown. */
export function monthChoices(today, shown = '') {
  const current = today.slice(0, 7);
  const months = Array.from({ length: MONTH_CHOICES }, (_, i) => shiftMonth(current, -i));
  if (shown && shown < months.at(-1)) months.push(shown);
  return months.map((key) => ({ key, label: monthName.format(monthStart(key)) }));
}

/** "Desember 2026" for a whole month, else "3–9 Des 2026". */
export const reportPeriod = (dates) => (wholeMonth(dates) ? monthName.format(monthStart(wholeMonth(dates))) : periodText(dates));

// ── Days ────────────────────────────────────────────────────────────

/**
 * What a day says: 'met' or 'outside' the limit, 'data' (enough hours, no limit),
 * 'partial' (too few hours to judge), 'none', 'running', or '' for a day that is
 * still to come or lies before the site existed.
 */
export function dayVerdict(cell, figure) {
  if (cell.future || (!cell.expected && !cell.received)) return '';
  if (cell.running) return 'running';
  if (!cell.filled) return 'none';
  if (cell.filled < MIN_HOURS) return 'partial';
  if (!hasLimit(figure)) return 'data';
  return isOutsideLimit(cell.avg, asRule(figure)) ? 'outside' : 'met';
}

const isLoad = (field) => columnUnit(field) === 'mg/L';

/** Kilograms carried in one hour: mg/L is g/m³. */
const hourLoad = (hour, field) => (hour.volume != null && hour[field] ? hour[field][0] * hour.volume / 1000 : null);

/**
 * Everything the report shows, from the server's answer: `quality` has one entry per
 * judged parameter with its days, `flow` and `loads` what was discharged, `days` one
 * row per calendar day.
 */
export function buildReport(report, dates) {
  const timeZone = report.site.timezone;
  const { shown, unfitted } = parameters(report);
  const cellsOf = (field) => periodCells(report, field, { dates, timeZone, step: 'day' });
  const quality = shown.filter((field) => field !== 'debit').map((field) => {
    const figure = report.fields[field];
    const days = cellsOf(field).map((cell) => ({ ...cell, verdict: dayVerdict(cell, figure) }));
    const met = days.filter((day) => day.verdict === 'met').length;
    const outside = days.filter((day) => day.verdict === 'outside').length;
    return { field, label: columnLabel(field), figure, days, met, outside, judged: met + outside };
  });

  const flowCells = shown.includes('debit') ? cellsOf('debit') : null;
  const loadFields = flowCells ? quality.map((item) => item.field).filter(isLoad) : [];
  const offset = timezoneOffsetMs(parseUTC(report.date_from).getTime(), timeZone);
  const loads = Object.fromEntries(loadFields.map((field) => [field, { total: 0, hours: 0, perDay: {} }]));
  for (const hour of report.hours) {
    const date = new Date(parseUTC(hour.ts).getTime() + offset).toISOString().slice(0, 10);
    for (const field of loadFields) {
      const kilograms = hourLoad(hour, field);
      if (kilograms === null) continue;
      loads[field].total += kilograms;
      loads[field].hours += 1;
      loads[field].perDay[date] = (loads[field].perDay[date] ?? 0) + kilograms;
    }
  }

  const calendar = shown.length ? cellsOf(shown[0]) : [];
  const days = calendar.map((cell, i) => {
    const verdicts = quality.map((item) => item.days[i].verdict);
    return {
      date: cell.date, label: cell.label, short: cell.short, day: cell.day, received: cell.received, running: cell.running,
      // The hours of the day in which anything arrived at all.
      filled: Math.max(0, ...quality.map((item) => item.days[i].filled), flowCells?.[i].filled ?? 0),
      due: verdicts.some(Boolean) || Boolean(!cell.future && cell.expected),
      judged: verdicts.some((verdict) => ['met', 'outside', 'data'].includes(verdict)),
      values: Object.fromEntries(quality.map((item) => [item.field, { avg: item.days[i].avg, verdict: item.days[i].verdict }])),
      volume: flowCells?.[i].volume ?? null,
      loads: Object.fromEntries(loadFields.map((field) => [field, loads[field].perDay[cell.date] ?? null])),
    };
  }).filter((day) => day.due);

  return {
    quality, unfitted, days, loadFields,
    flow: flowCells ? { total: report.fields.debit.volume_m3 ?? 0, perDay: (report.fields.debit.avg ?? 0) * MINUTES_PER_DAY } : null,
    loads: loadFields.map((field) => ({
      field, label: columnLabel(field), total: loads[field].total, perDay: loads[field].hours ? loads[field].total / loads[field].hours * 24 : 0,
    })).filter((load) => load.total > 0),
  };
}

/** The days for a table to read: a run of days without any data becomes one row. */
export function dayRows(days) {
  const rows = [];
  for (const day of days) {
    const empty = !day.received && !day.running;
    const last = rows.at(-1);
    if (empty && last?.empty) {
      last.to = day.date;
      last.count += 1;
      last.label = periodText({ from: last.date, to: day.date });
      last.short = last.label.replace(/ \d{4}$/, '');
    } else rows.push({ ...day, empty, to: day.date, count: 1 });
  }
  return rows;
}

/** The rows of the hourly format in Lampiran IV: flow in m³/day and loads in kg/day. */
export function hourRows(report, fields, loadFields) {
  return report.hours.map((hour) => {
    const flow = hour.debit ? hour.debit[0] * MINUTES_PER_DAY : null;
    return {
      ts: hour.ts,
      values: fields.map((field) => hour[field]?.[0] ?? null),
      flow,
      loads: loadFields.map((field) => (flow !== null && hour[field] ? hour[field][0] * flow / 1000 : null)),
    };
  });
}

// ── Sentences ───────────────────────────────────────────────────────

const join = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} dan ${words.at(-1)}` : words[0] ?? '');

/** The outcome in one sentence, and how to colour it: 'met', 'outside' or 'open'. */
export function headline({ quality }) {
  const judged = quality.filter((item) => item.judged);
  if (!judged.length) return { tone: 'open', text: 'Belum ada hari yang bisa dinilai pada periode ini.' };
  const failed = judged.filter((item) => item.outside);
  if (failed.length === 1) {
    const [item] = failed;
    return { tone: 'outside', text: `${item.label} di luar baku mutu pada ${item.outside} dari ${item.judged} hari yang dinilai.` };
  }
  if (failed.length) return { tone: 'outside', text: `${join(failed.map((item) => `${item.label} (${item.outside} hari)`))} di luar baku mutu.` };
  const days = new Set(judged.map((item) => item.judged));
  const who = judged.length === 1 ? judged[0].label : 'Semua parameter';
  return { tone: 'met', text: `${who} memenuhi baku mutu di ${days.size === 1 ? `${judged[0].judged} hari` : 'setiap hari'} yang dinilai.` };
}

/** What the outcome does not cover: the days nobody can judge. '' when it covers all. */
export function coverageText({ days }) {
  const over = days.filter((day) => !day.running);
  const open = over.filter((day) => !day.judged);
  if (!open.length) return '';
  const empty = open.filter((day) => !day.received).length;
  const reasons = [
    empty ? `${empty} hari tanpa data` : '',
    open.length > empty ? `${open.length - empty} hari terisi kurang dari ${MIN_HOURS} jam` : '',
  ].filter(Boolean);
  const judged = over.length - open.length;
  return `${judged ? `Hanya ${judged} dari ${over.length} hari yang bisa dinilai: ` : ''}${join(reasons)}.`;
}

/** Plain facts under the outcome. */
export function factTexts(report, { quality, unfitted }) {
  const { missing, waiting, marked, pct } = report.delivery;
  const doubtful = quality.filter((item) => item.figure.doubtful).map((item) => `${item.label} ${countText(item.figure.doubtful)}`);
  const parts = [`${countText(report.received)} bacaan diterima`, missing ? `${countText(missing)} hilang` : 'tidak ada yang hilang',
    waiting ? `${countText(waiting)} menunggu kiriman berikutnya` : ''].filter(Boolean);
  return [
    `Data masuk ${pct === null ? '—' : percentText(pct, 100)}: ${parts.join(', ')}.`,
    doubtful.length ? `Bacaan yang diragukan tidak ikut dihitung: ${join(doubtful)}.` : '',
    marked ? `${countText(marked)} kiriman bertanda kalibrasi, berhenti, atau rusak.` : '',
    unfittedText(unfitted),
  ].filter(Boolean);
}

export const metText = (item) => (item.judged ? `${item.met} dari ${item.judged} hari` : (hasLimit(item.figure) ? 'Belum bisa dinilai' : 'Baku mutu belum diatur'));
export const metPercent = (item) => (item.judged ? percentText(item.met, item.judged) : '');

const shortMoment = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "3 Des, 13:53" on the site's clock. */
export function shortTime(ts, timeZone) {
  const at = parseUTC(ts).getTime();
  const local = new Date(at + timezoneOffsetMs(at, timeZone));
  return `${shortMoment.format(local)}, ${local.toISOString().slice(11, 16)}`;
}
const minutesBetween = (from, to) => (parseUTC(to) - parseUTC(from)) / 60000;

/** "3 Des, 13:53 – 22 Des, 08:03", within one day "3 Des, 13:53 – 14:58". */
function spanText({ from, to }, zone) {
  const [start, end] = [from ? shortTime(from, zone) : 'Sejak awal', to ? shortTime(to, zone) : 'belum ada data lagi'];
  return `${start} – ${from && to && start.split(',')[0] === end.split(',')[0] ? end.split(', ')[1] : end}`;
}

export function gapRow(gap, report) {
  const zone = report.site.timezone;
  // The count covers this period only, the silence may have begun before it or gone on after.
  const beyond = (gap.from && parseUTC(gap.from) < parseUTC(report.date_from)) || (gap.to && parseUTC(gap.to) > parseUTC(report.date_to));
  return {
    key: gap.from ?? 'start',
    from: gap.from ? shortTime(gap.from, zone) : 'Sejak awal',
    to: gap.to ? shortTime(gap.to, zone) : 'belum ada data lagi',
    span: spanText(gap, zone),
    lasted: durationText(minutesBetween(gap.from ?? report.date_from, gap.to ?? report.generated_at)),
    missing: `${countText(gap.missing)} bacaan${beyond ? ' di periode ini' : ''}`,
    cause: gap.cause ?? 'Penyebab tidak tercatat',
    note: gap.note ?? '',
  };
}

export const shortGapsText = ({ count, missing }) => (
  count ? `${countText(count)} jeda di bawah 1 jam, total ${countText(missing)} bacaan.` : '');

export function episodeRow(episode, report) {
  const zone = report.site.timezone;
  const minutes = minutesBetween(episode.from, episode.to);
  return {
    key: `${episode.field}${episode.from}`,
    minutes,
    label: columnLabel(episode.field),
    from: shortTime(episode.from, zone),
    lasted: minutes ? durationText(minutes) : 'satu bacaan',
    count: `${countText(episode.count)} bacaan`,
    peak: `${episode.above ? 'tertinggi' : 'terendah'} ${valueText(episode.peak)}`,
    limit: `batas ${valueText(episode.limit)}`,
  };
}

/** Longest first: those matter most in a list that is cut short. */
export const longestFirst = (rows) => [...rows].sort((a, b) => b.minutes - a.minutes);

export const METHOD = `Cara menilai: rata-rata satu hari dibandingkan dengan baku mutu lokasi, dan satu hari dinilai bila datanya terisi minimal ${MIN_HOURS} jam (Permen LHK P.93/2018, Pasal 7).`;

/** "24 Des, 12:10" while the period has not ended yet, else ''. */
export function runningUntil(report, dates) {
  const end = Date.parse(periodBounds(dates, report.site.timezone).date_to);
  return parseUTC(report.date_to).getTime() < end ? shortTime(report.date_to, report.site.timezone) : '';
}

/** Discharge and loads with their usual amount per day. */
export function amountRows({ flow, loads }) {
  if (!flow) return [];
  return [
    { label: 'Debit', value: `${amountText(flow.total)} m³`, note: `rata-rata ${amountText(flow.perDay)} m³ per hari` },
    ...loads.map((load) => ({ label: `Beban ${load.label}`, value: `${amountText(load.total)} kg`, note: `rata-rata ${amountText(load.perDay)} kg per hari` })),
  ];
}
