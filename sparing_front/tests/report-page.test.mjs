import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';
import {
  amountRows, buildReport, coverageText, dayRows, episodeRow, factTexts, gapRow, headline, hourRows, longestFirst, metText, monthChoices,
  monthDates, parseView, reportPeriod, runningUntil, shiftMonth, viewDates, viewQuery, wholeMonth,
} from '../resources/js/Utils/report.js';
import { buildPdf, buildWorkbook, fileName } from '../resources/js/Utils/reportExport.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real account check and router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => ({
    getSites: async () => globalThis.__sites, generateReport: (...asked) => globalThis.__report(...asked),
  });`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
};
const standIns = {
  name: 'report-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0report:${name}` : null;
  },
  load: (id) => (id.startsWith('\0report:') ? STAND_INS[id.slice(8)] : null),
};

test.before(async () => {
  const [{ default: vue }, { createServer }] = await Promise.all([import('@vitejs/plugin-vue'), import('vite')]);
  vite = await createServer({
    appType: 'custom', configFile: false, logLevel: 'silent', plugins: [standIns, vue()],
    resolve: { alias: { '@': resolve(projectRoot, 'resources/js') } },
    root: projectRoot, server: { middlewareMode: true },
  });
});
test.after(async () => { await vite?.close(); });

const load = async (path) => (await vite.ssrLoadModule(`/resources/js/${path}.vue`)).default;
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const routes = ['/reports', '/history', '/loggers'].map((path) => ({ path, component: { render: () => null } }));

const WIB = 'Asia/Jakarta';
const dates = { from: '2026-12-01', to: '2026-12-31' };
const FIGURE = { zeros: 0, doubtful: 0, breach: 0, limit_min: null, limit_max: null, min: { value: 1, ts: '2026-12-01T00:00:00' }, max: { value: 9, ts: '2026-12-01T00:00:00' } };
/** `count` hours from local hour `from` of day `day`, 1 m³/min, with the given averages. */
const hours = (day, count, { ph, tss }, from = 0) => Array.from({ length: count }, (_, i) => ({
  ts: new Date(Date.UTC(2026, 11, day, from + i - 7)).toISOString().slice(0, 19),
  received: 30, ...(ph == null ? {} : { ph: [ph, ph, ph, 30, 0] }), tss: [tss, tss, tss, 30, 0], debit: [1, 1, 1, 30, 0], volume: 60,
}));
// 1 Dec full, 2 Dec pH outside, 3 Dec 19 hours, 4 Dec nothing, 5 Dec running since 10:00.
const report = {
  site: { uid: 'A-LOG', name: 'IPAL A', company_name: 'PT A', timezone: WIB },
  date_from: '2026-11-30T17:00:00+00:00', date_to: '2026-12-05T03:00:00+00:00', due_from: '2026-11-30T17:00:00+00:00', generated_at: '2026-12-05T03:00:00+00:00',
  expected_per_hour: 30, received: 2220, delivery: { missing: 870, waiting: 25, marked: 0, pct: 71.8 },
  fields: {
    ph: { ...FIGURE, count: 2200, doubtful: 20, breach: 650, avg: 7.9, limit_min: 6, limit_max: 9 },
    tss: { ...FIGURE, count: 2220, avg: 100, limit_max: 200 },
    cod: { ...FIGURE, count: 2220, zeros: 2220, avg: 0, limit_max: 300 },
    debit: { ...FIGURE, count: 2220, avg: 1, volume_m3: 4440 },
  },
  hours: [
    ...hours(1, 24, { ph: 7, tss: 100 }), ...hours(2, 24, { ph: 9.4, tss: 100 }), ...hours(3, 19, { ph: 9.9, tss: 100 }), ...hours(5, 10, { ph: 7, tss: 50 }),
  ],
  gaps: [
    { from: '2026-12-03T12:00:00+00:00', to: '2026-12-04T17:00:00+00:00', missing: 869, cause: 'Internet lokasi putus', note: 'Modem diganti.' },
  ],
  short_gaps: { count: 1, missing: 1 },
  episodes: [
    { field: 'ph', from: '2026-12-01T17:00:00+00:00', to: '2026-12-01T17:00:00+00:00', count: 1, above: true, peak: 9.1, limit: 9 },
    { field: 'ph', from: '2026-12-02T01:00:00+00:00', to: '2026-12-02T13:30:00+00:00', count: 375, above: true, peak: 9.9, limit: 9 },
  ],
};
const built = buildReport(report, dates);

test('the view is a month or a range of days, kept in the URL', () => {
  for (const query of [{ site: 'A-LOG', month: '2026-11' }, { site: 'A-LOG', from: '2026-12-03', to: '2026-12-09' }, {}]) assert.deepEqual(viewQuery(parseView(query)), query);
  assert.deepEqual(parseView({ month: '2026-13', from: '2026-12-09', to: '2026-12-03', site: ['x'] }), { site: '', month: '', from: '', to: '' });
  assert.equal(parseView({ from: '2026-01-01', to: '2026-12-03' }).from, '');           // the server refuses more than 92 days
  assert.equal(parseView({ month: '2026-11', from: '2026-12-03', to: '2026-12-09' }).month, '');
});

test('without a choice it is the month running at the site', () => {
  const newYearInWib = Date.parse('2026-12-31T17:30:00Z');
  assert.deepEqual(viewDates(parseView({}), WIB, newYearInWib), { from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(viewDates(parseView({}), 'UTC', newYearInWib), dates);
  assert.deepEqual([monthDates('2028-02').to, shiftMonth('2026-01', -1), shiftMonth('2026-12', 1)], ['2028-02-29', '2025-12', '2027-01']);
  const months = monthChoices('2026-12-24', '2024-01');
  assert.deepEqual([months.length, months[0], months.at(-2).key, months.at(-1).key], [25, { key: '2026-12', label: 'Desember 2026' }, '2025-01', '2024-01']);
  assert.deepEqual([reportPeriod(dates), wholeMonth({ from: '2026-12-01', to: '2026-12-30' }), reportPeriod({ from: '2026-12-03', to: '2026-12-09' })],
    ['Desember 2026', '', '3–9 Des 2026']);
});

test('a day is judged by its average, and only with 20 hours of data', () => {
  const [ph, tss] = built.quality;
  assert.deepEqual(ph.days.slice(0, 6).map((day) => day.verdict), ['met', 'outside', 'partial', 'none', 'running', '']);
  assert.deepEqual([ph.met, ph.outside, ph.judged, metText(ph)], [1, 1, 2, '1 dari 2 hari']);
  assert.deepEqual([tss.met, tss.judged], [2, 2]);
  const edge = (count) => buildReport({ ...report, hours: hours(1, count, { ph: 7, tss: 1 }) }, dates).quality[0].days[0].verdict;
  assert.deepEqual([edge(19), edge(20)], ['partial', 'met']);
  // A parameter whose values are all doubtful that day is not judged; the others are.
  const doubtful = buildReport({ ...report, hours: hours(1, 24, { tss: 1 }) }, dates);
  assert.deepEqual([doubtful.quality[0].days[0].verdict, doubtful.quality[1].days[0].verdict, doubtful.days[0].judged], ['none', 'met', true]);
  // Without a limit there is no verdict, and days from before the site existed are nobody's fault.
  const open = buildReport({ ...report, due_from: '2026-12-02T17:00:00+00:00', hours: hours(3, 24, { ph: 7, tss: 1 }), fields: { ...report.fields, tss: { ...report.fields.tss, limit_max: null } } }, dates);
  assert.deepEqual([open.quality[1].days[2].verdict, metText(open.quality[1])], ['data', 'Baku mutu belum diatur']);
  assert.deepEqual(open.days.map((day) => day.date), ['2026-12-03', '2026-12-04', '2026-12-05']);
  assert.deepEqual(built.unfitted, ['cod']);
});

test('a run of days without data is one row', () => {
  const quiet = buildReport({ ...report, date_to: '2026-12-31T17:00:00+00:00' }, dates);
  assert.deepEqual(dayRows(quiet.days).map((row) => [row.short, row.count, row.empty]), [
    ['Sel, 1 Des', 1, false], ['Rab, 2 Des', 1, false], ['Kam, 3 Des', 1, false], ['Jum, 4 Des', 1, true], ['Sab, 5 Des', 1, false], ['6–31 Des', 26, true]]);
  assert.equal(quiet.days.length, 31);
});

test('loads follow flow times concentration, in the units of Lampiran IV', () => {
  // 60 m³ an hour at 100 mg/L is 6 kg an hour.
  assert.deepEqual(built.days.slice(0, 2).map((day) => [day.volume, day.loads.tss, day.filled]), [[1440, 144, 24], [1440, 144, 24]]);
  assert.equal(Math.round(built.loads[0].total), 24 * 6 * 2 + 19 * 6 + 10 * 3);
  assert.deepEqual(amountRows(built).map((row) => [row.label, row.value, row.note]), [
    ['Debit', '4.440 m³', 'rata-rata 1.440 m³ per hari'], ['Beban TSS', '432 kg', 'rata-rata 135 kg per hari']]);
  // The example in the regulation: 146.3 mg/L at 800 m³/day is 117 kg/day.
  const [hour] = hourRows({ hours: [{ ts: 'x', cod: [146.3], debit: [800 / 1440] }] }, ['cod'], ['cod']);
  assert.deepEqual([Math.round(hour.flow), Math.round(hour.loads[0])], [800, 117]);
  assert.deepEqual(hourRows({ hours: [{ ts: 'x', cod: [100] }] }, ['ph', 'cod'], ['cod'])[0], { ts: 'x', values: [null, 100], flow: null, loads: [null] });
  assert.equal(buildReport({ ...report, fields: { ph: report.fields.ph } }, dates).flow, null);
});

test('the outcome never claims more than the days that could be judged', () => {
  assert.deepEqual(headline(built), { tone: 'outside', text: 'pH di luar baku mutu pada 1 dari 2 hari yang dinilai.' });
  assert.equal(coverageText(built), 'Hanya 2 dari 4 hari yang bisa dinilai: 1 hari tanpa data dan 1 hari terisi kurang dari 20 jam.');
  const item = (label, met, outside) => ({ label, met, outside, judged: met + outside });
  const say = (...quality) => headline({ quality }).text;
  assert.equal(say(item('pH', 23, 0), item('TSS', 23, 0)), 'Semua parameter memenuhi baku mutu di 23 hari yang dinilai.');
  assert.equal(say(item('pH', 20, 0), item('TSS', 23, 0)), 'Semua parameter memenuhi baku mutu di setiap hari yang dinilai.');
  assert.equal(say(item('pH', 3, 0)), 'pH memenuhi baku mutu di 3 hari yang dinilai.');
  assert.equal(say(item('pH', 1, 9), item('TSS', 8, 2)), 'pH (9 hari) dan TSS (2 hari) di luar baku mutu.');
  // Nothing judged is not "fine".
  assert.deepEqual(headline({ quality: [item('pH', 0, 0)] }), { tone: 'open', text: 'Belum ada hari yang bisa dinilai pada periode ini.' });
  assert.equal(coverageText({ days: [{ judged: false, received: 5 }, { judged: false, received: 0 }] }), '1 hari tanpa data dan 1 hari terisi kurang dari 20 jam.');
  assert.equal(coverageText({ days: [{ judged: true, received: 5 }, { judged: false, running: true, received: 5 }] }), '');
  assert.deepEqual(factTexts(report, built), [
    'Data masuk 71,8%: 2.220 bacaan diterima, 870 hilang, 25 menunggu kiriman berikutnya.', 'Bacaan yang diragukan tidak ikut dihitung: pH 20.', 'COD selalu 0, jadi tidak ditampilkan.']);
  assert.equal(runningUntil(report, dates), '5 Des, 10:00');
  assert.equal(runningUntil({ ...report, date_to: '2026-12-31T17:00:00+00:00' }, dates), '');
});

test('silences and episodes are told on the site clock', () => {
  assert.deepEqual(gapRow(report.gaps[0], report), {
    key: '2026-12-03T12:00:00+00:00', from: '3 Des, 19:00', to: '5 Des, 00:00', span: '3 Des, 19:00 – 5 Des, 00:00', lasted: '1 hari 5 jam', missing: '869 bacaan', cause: 'Internet lokasi putus', note: 'Modem diganti.' });
  const open = gapRow({ from: null, to: null, missing: 5, cause: null, note: null }, report);
  assert.deepEqual([open.span, open.lasted, open.cause], ['Sejak awal – belum ada data lagi', '4 hari 10 jam', 'Penyebab tidak tercatat']);
  assert.equal(gapRow({ from: '2026-12-03T01:00:00', to: '2026-12-03T03:30:00', missing: 74 }, report).span, '3 Des, 08:00 – 10:30');
  const older = gapRow({ from: '2026-11-20T01:00:00', to: null, missing: 3190 }, report);
  assert.deepEqual([older.span, older.missing], ['20 Nov, 08:00 – belum ada data lagi', '3.190 bacaan di periode ini']);
  const rows = longestFirst(report.episodes.map((episode) => episodeRow(episode, report)));
  assert.deepEqual(rows.map((row) => [row.from, row.lasted, row.peak, row.limit]), [
    ['2 Des, 08:00', '12 jam 30 menit', 'tertinggi 9,90', 'batas 9,00'], ['2 Des, 00:00', 'satu bacaan', 'tertinggi 9,10', 'batas 9,00']]);
});

test('the page shows the account its own sites and the judged month', async () => {
  const kept = {};
  globalThis.localStorage = { getItem: (name) => kept[name] ?? null, setItem: (name, value) => { kept[name] = value; }, removeItem: (name) => { delete kept[name]; } };
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Reports/Index.vue');
  globalThis.__sites = ['A-LOG', 'B-LOG'].map((uid) => ({ uid, name: `IPAL ${uid}`, company_name: 'PT A', timezone: WIB }));
  const asked = [];
  globalThis.__report = async (params) => { asked.push(params); return report; };
  const open = async (user, query) => {
    localStorage.setItem('user', JSON.stringify(user));
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push({ path: '/reports', query });
    let state;
    const app = createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } });
    await renderToString(app.use(router));
    await state.loadSites();
    if (state.site.value) await state.load();
    const html = await renderToString(createSSRApp({ ...page, setup: () => state }).use(router));
    return { state, html, words: text(html) };
  };
  const query = { month: '2026-12' };
  const { html, words } = await open({ role: 'viewer', sites: ['B-LOG'] }, { ...query, site: 'A-LOG' });
  assert.deepEqual(asked, [{ site_uid: 'B-LOG', period_from: '2026-12-01', period_to: '2026-12-31' }]);
  assert.doesNotMatch(words, /IPAL A-LOG/);
  assert.match(words, /IPAL B-LOG , PT A\. Desember 2026, jam WIB\. Masih berjalan, angka sampai 5 Des, 10:00\. pH di luar baku mutu pada 1 dari 2 hari/);
  assert.match(words, /pH batas 6–9 1 dari 2 hari 50% 7,90/);
  assert.match(words, /TSS batas 200 mg\/L 2 dari 2 hari 100%/);
  assert.match(words, /Kam, 3 Des 19 jam, tidak dinilai 9,90 .* Jum, 4 Des Tidak ada data .* Sab, 5 Des belum selesai/);
  assert.match(words, /3 Des, 19:00 – 5 Des, 00:00 1 hari 5 jam, 869 bacaan Internet lokasi putus Modem diganti\. Selain itu ada 1 jeda di bawah 1 jam, total 1 bacaan\./);
  assert.match(html, /href="\/history\?site=B-LOG&amp;period=custom&amp;from=2026-12-02&amp;to=2026-12-02"/);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  for (const role of ['viewer', 'operator']) assert.match((await open({ role, sites: [] }, query)).words, /Belum ada lokasi yang bisa dilihat akun ini/);
  assert.equal(asked.length, 1);
  // A failure is said, and figures of another period do not stand in.
  globalThis.__report = async () => { throw new Error('500'); };
  const failed = await open({ role: 'admin', sites: [] }, query);
  assert.match(failed.words, /Laporan belum bisa dimuat\. Muat ulang untuk mencoba lagi\./);
  assert.doesNotMatch(failed.words, /Pemenuhan baku mutu/);
  // No data: said as such, with the silence and its cause, and nothing to download.
  globalThis.__report = async () => ({ ...report, received: 0, fields: {}, hours: [], episodes: [], delivery: { missing: 3000, waiting: 0, marked: 0, pct: 0 } });
  const empty = await open({ role: 'admin', sites: [] }, query);
  assert.match(empty.words, /Tidak ada bacaan kualitas air pada periode ini\..*Internet lokasi putus/);
  assert.doesNotMatch(empty.words, /memenuhi baku mutu di/);
  assert.equal(empty.state.savable.value, false);
});

test('a month is one click away, and never one that has not started', async () => {
  const MonthPicker = await load('Components/Reports/MonthPicker');
  const draw = (view, shown) => renderToString(createSSRApp({ render: () => h(MonthPicker, { view, dates: shown, today: '2026-12-24' }) }));
  assert.match(await draw(parseView({}), dates), /aria-label="Bulan berikutnya" disabled/);
  assert.doesNotMatch(await draw(parseView({ month: '2026-11' }), monthDates('2026-11')), /aria-label="Bulan berikutnya" disabled/);
  assert.match(await draw(parseView({ from: '2026-12-03', to: '2026-12-09' }), { from: '2026-12-03', to: '2026-12-09' }), /value="2026-12-03".*value="2026-12-09"/s);
});

test('the Excel file holds the recap, every day and every hour as numbers', () => {
  const read = XLSX.read(XLSX.write(buildWorkbook({ report, dates }), { type: 'buffer', bookType: 'xlsx' }), { cellNF: true });
  assert.deepEqual(read.SheetNames, ['Rekap', 'Per hari', 'Per jam', 'Data tidak ada', 'Di luar baku mutu', 'Keterangan']);
  const rows = (name) => XLSX.utils.sheet_to_json(read.Sheets[name], { header: 1, raw: false });
  const named = (name, row) => Object.fromEntries(rows(name)[0].map((head, i) => [head, rows(name)[row][i]]));
  const ph = named('Rekap', 1);
  assert.deepEqual([ph.Parameter, ph['Baku mutu'], ph['Hari memenuhi'], ph['Hari dinilai'], ph['Pemenuhan (%)']], ['pH', '6–9', '1', '2', '50']);
  assert.deepEqual(rows('Rekap').slice(-2), [['Debit', 'm³', '4440', '1440'], ['Beban TSS', 'kg', '432', '134.65']]);
  const third = named('Per hari', 3);
  assert.deepEqual([third.Tanggal, third['Rata-rata pH'], third['Penilaian pH'], third['Debit (m³)'], third['Jam terisi']], ['03/12/2026', '9.9', 'tidak dinilai', '1140', '19']);
  const hour = named('Per jam', 1);
  assert.deepEqual([hour['Mulai jam (WIB)'], hour['Debit (m³/hari)'], hour['Beban TSS (kg/hari)']], ['01/12/2026 00:00', '1440', '144']);
  assert.equal(read.Sheets['Per jam'].B2.t, 'n');
  assert.equal(rows('Per jam').length, 1 + report.hours.length);
  assert.deepEqual([named('Data tidak ada', 1)['Lama (menit)'], named('Data tidak ada', 1).Keterangan], ['1740', 'Modem diganti.']);
  assert.equal(rows('Di luar baku mutu').length, 3);
  assert.equal(fileName({ report, dates }, 'xlsx'), 'sparing-laporan-A-LOG-2026-12.xlsx');
  assert.equal(fileName({ report, dates: { from: '2026-12-03', to: '2026-12-09' } }, 'pdf'), 'sparing-laporan-A-LOG-2026-12-03_2026-12-09.pdf');
});

test('the PDF tells the same story as the page', () => {
  const nh3n = { ...report.fields.tss };
  const pdf = buildPdf({ report: { ...report, fields: { ...report.fields, nh3n }, hours: report.hours.map((hour) => ({ ...hour, nh3n: hour.tss })) }, dates });
  const raw = Buffer.from(pdf.output('arraybuffer')).toString('latin1');
  for (const words of [/pH di luar baku mutu pada 1 dari 2 hari yang dinilai/, /Hanya 2 dari 4 hari yang bisa dinilai/, /\(NH3-N/, /Pasal 7/, /Internet lokasi putus\. Modem/, /12 jam 30 menit/, /19\/24/]) assert.match(raw, words);
  const many = Array.from({ length: 50 }, (_, i) => ({ ...report.episodes[1], from: `2026-12-02T01:${String(i).padStart(2, '0')}:00+00:00` }));
  assert.match(Buffer.from(buildPdf({ report: { ...report, episodes: many }, dates }).output('arraybuffer')).toString('latin1'), /Ini 20 kejadian terlama dari 50/);
});
