import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';
import {
  activeRules, cellTone, columnChoices, dataParams, fieldsOf, kindTabs, limitText, parseView, periodBounds,
  periodDates, periodText, rowNotes, shownColumns, tableLines, valueText, viewQuery,
} from '../resources/js/Utils/history.js';
import {
  ExportTooLarge, buildWorkbook, exportFileName, fetchAllRows,
} from '../resources/js/Utils/historyExport.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real account check and router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => ({
    getSites: async () => globalThis.__historySites, getData: async () => ({ items: [], total: 0 }), getAlertRules: async () => [],
  });`,
  AppLayout: `export default { render: () => null };`,
};
const standIns = {
  name: 'history-stand-ins', enforce: 'pre',
  // "@/" is already a full path here.
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0history:${name}` : null;
  },
  load: (id) => (id.startsWith('\0history:') ? STAND_INS[id.slice(9)] : null),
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

const load = async (name) => (await vite.ssrLoadModule(`/resources/js/Components/History/${name}.vue`)).default;
const render = (component, props) => renderToString(createSSRApp({ render: () => h(component, props) }));
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const WITA = 'Asia/Makassar';
const NOW = Date.parse('2026-12-23T23:30:00Z'); // 24 Dec 06:30 WIB, 07:30 WITA; still 23 Dec in UTC
const RULES = activeRules([
  { field: 'ph', warning_min: 6.5, warning_max: 8.5, danger_min: 6, danger_max: 9, is_active: true },
  { field: 'tss', warning_max: 150, danger_max: 200, is_active: true },
  { field: 'cod', danger_max: 300, is_active: true },
  { field: 'debit', danger_max: 1, is_active: false },
]);
const row = (ts, over = {}) => ({
  id: ts, ts, ph: 7, tss: 100, cod: 0, debit: 5, quality_flag: null, quality_fields: null, op_status: null, ...over,
});

test('the period is whole days on the site clock, also before 07:00 WIB', () => {
  const view = parseView({});
  assert.deepEqual(periodDates(view, WITA, NOW), { from: '2026-12-18', to: '2026-12-24' }); // 7 days, today included
  assert.deepEqual(periodDates({ ...view, period: 'today' }, WITA, NOW), { from: '2026-12-24', to: '2026-12-24' });
  assert.equal(periodDates({ ...view, period: '30d' }, WITA, NOW).from, '2026-11-25');
  const day = { from: '2026-12-24', to: '2026-12-24' };
  // 00:00–24:00 local, not 07:00–07:00.
  assert.deepEqual(periodBounds(day, 'Asia/Jakarta'), { date_from: '2026-12-23T17:00:00.000Z', date_to: '2026-12-24T17:00:00.000Z' });
  assert.deepEqual(periodBounds(day, WITA), { date_from: '2026-12-23T16:00:00.000Z', date_to: '2026-12-24T16:00:00.000Z' });
  assert.equal(periodText(day), '24 Des 2026');
  assert.equal(periodText({ from: '2026-12-18', to: '2026-12-24' }), '18–24 Des 2026');
  assert.equal(periodText({ from: '2026-11-28', to: '2026-12-04' }), '28 Nov – 4 Des 2026');
  assert.equal(periodText({ from: '2025-12-30', to: '2026-01-02' }), '30 Des 2025 – 2 Jan 2026');
});

test('the view survives a trip through the URL and ignores nonsense', () => {
  const query = { site: 'A-LOG', period: 'custom', from: '2026-12-01', to: '2026-12-05', view: 'hourly', only: 'breach', cols: 'ph,cod', page: '3' };
  assert.deepEqual(viewQuery(parseView(query)), query);
  assert.deepEqual(viewQuery(parseView({})), {});
  assert.deepEqual(parseView({}), { site: '', period: '7d', from: '', to: '', interval: 'raw', only: '', cols: [], page: 1 });
  for (const bad of [{ from: '2026-12-05', to: '2026-12-01' }, { from: '2026-02-31', to: '2026-03-02' }, { from: 'x' }]) {
    assert.equal(parseView({ period: 'custom', ...bad }).period, '7d');
  }
  // Averages hold no doubtful or calibration rows.
  assert.equal(parseView({ view: 'daily', only: 'flagged' }).only, '');
  assert.deepEqual(kindTabs('daily').map((tab) => tab.label), ['Semua hari', 'Di luar baku mutu']);
  assert.deepEqual(parseView({ cols: 'ph,password', page: '0' }), { ...parseView({}), cols: ['ph'] });
});

test('the request names the site, the kind and the exact instants', () => {
  assert.deepEqual(dataParams(parseView({ only: 'flagged', page: '2' }), { site: 'A', timeZone: WITA, perPage: 50, now: NOW }), {
    site_uid: 'A', date_from: '2026-12-17T16:00:00.000Z', date_to: '2026-12-24T16:00:00.000Z',
    interval: 'raw', order: 'desc', page: 2, per_page: 50, only: 'flagged',
  });
});

test('a sensor that only ever sends 0 is left out but can be switched on', () => {
  const choices = columnChoices({ ph: { rows: 9, zeros: 0 }, debit: { rows: 9, zeros: 9 }, cod: { rows: 9, zeros: 9 }, tss: { rows: 9, zeros: 2 } });
  assert.deepEqual(choices.map((choice) => [choice.field, choice.shown, choice.note]), [
    ['ph', true, ''], ['tss', true, ''], ['cod', false, 'selalu 0'], ['debit', true, ''], // no flow is a reading
  ]);
  assert.deepEqual(shownColumns(choices), ['ph', 'tss', 'debit']);
  assert.deepEqual(shownColumns(choices, ['cod', 'ph', 'temp']), ['ph', 'cod']); // temp: no such readings here
  assert.deepEqual(shownColumns(choices, ['temp']), ['ph', 'tss', 'debit']);
  assert.deepEqual(fieldsOf([row('a'), row('b', { ph: null })]).ph, { rows: 1, zeros: 0 });
});

test('values are judged by the site limits, never when doubtful', () => {
  assert.equal(cellTone(row('a', { tss: 250 }), 'tss', RULES), 'breach');
  assert.equal(cellTone(row('a', { ph: 5.5 }), 'ph', RULES), 'breach');
  assert.equal(cellTone(row('a', { tss: 160 }), 'tss', RULES), '');         // past the early threshold only: inside the limit
  assert.equal(cellTone(row('a', { tss: 250 }), 'tss', {}), '');            // no limit known: no verdict
  assert.equal(cellTone(row('a', { debit: 5 }), 'debit', RULES), '');       // its limit is switched off
  const doubtful = row('a', { tss: 900, ph: 5.5, quality_flag: 'anomaly', quality_fields: ',tss,' });
  assert.equal(cellTone(doubtful, 'tss', RULES), 'doubt');
  assert.equal(cellTone(doubtful, 'ph', RULES), 'breach');                  // only TSS is doubtful
  assert.equal(cellTone(row('a', { tss: 900, op_status: -2 }), 'tss', RULES), 'off');
  assert.deepEqual([limitText(RULES.ph), limitText(RULES.tss), limitText(undefined)], ['batas 6–9', 'batas 200', '']);
  assert.deepEqual([valueText(1234.5), valueText(-0.001), valueText(null)], ['1.234,50', '0,00', '—']);
});

test('Keterangan says in words what colour shows', () => {
  const notes = (over, interval) => rowNotes(row('a', over), RULES, interval).map((note) => note.text);
  assert.deepEqual(notes({}), []);
  assert.deepEqual(notes({ tss: 250, ph: 5 }), ['pH dan TSS di luar baku mutu']);
  assert.deepEqual(notes({ tss: 250 }, 'hourly'), ['Rata-rata TSS di luar baku mutu']);
  assert.deepEqual(notes({ cod: 0, quality_flag: 'sensor_error', quality_fields: ',cod,' }), ['Nilai COD tidak berubah']);
  assert.deepEqual(notes({ ph: 13, quality_flag: 'sensor_error', quality_fields: ',ph,' }), ['Nilai pH tidak wajar']);
  assert.deepEqual(notes({ debit: 0, quality_flag: 'sensor_error', quality_fields: ',debit,' }), ['Tidak ada aliran']);
  assert.deepEqual(notes({ debit: 0, quality_flag: 'sensor_error', quality_fields: ',ph,debit,' }), ['pH dan Debit diragukan']);
  assert.deepEqual(notes({ tss: 250, quality_flag: 'anomaly', quality_fields: ',cod,ph,' }), ['TSS di luar baku mutu', 'pH dan COD diragukan']);
  assert.deepEqual(notes({ quality_flag: 'anomaly' }), ['Semua nilai diragukan']);
  assert.deepEqual(notes({ ph: null, tss: null, op_status: -2 }), ['Kalibrasi']); // the old page called it "Valid" in Excel
  assert.deepEqual(notes({ op_status: -9 }), ['Kode -9']);
});

test('lines: a heading per local day and a line where data is missing', () => {
  const rows = [
    row('2026-12-23T16:04:00'), row('2026-12-23T16:02:00'), row('2026-12-23T16:00:00'), // 24 Dec 00:00 WITA
    row('2026-12-23T15:58:00'),                                                          // 23 Dec 23:58
    row('2026-12-23T13:44:00'),                                                          // 2 h 14 min earlier
  ];
  const lines = tableLines(rows, { timeZone: WITA, rules: RULES, now: NOW });
  assert.deepEqual(lines.map((line) => line.text ?? line.time), [
    'Kamis, 24 Desember 2026', '00:04', '00:02', '00:00', 'Rabu, 23 Desember 2026', '23:58',
    'Tidak ada data selama 2 jam 14 menit', '21:44',
  ]);
  // Rows of one kind are far apart by nature: that is not missing data.
  assert.ok(tableLines(rows, { timeZone: WITA, gaps: false }).every((line) => line.type !== 'gap'));
  // A site that sends every 15 minutes has no gaps.
  const slow = [0, 1, 2, 3].map((i) => row(new Date(NOW - i * 15 * 60000).toISOString()));
  assert.ok(tableLines(slow, { timeZone: WITA }).every((line) => line.type !== 'gap'));
});

test('averages: hours and days, missing ones, and the one still running', () => {
  const hours = tableLines([{ ts: '2026-12-23T23:00:00', count: 14, tss: 100 }, { ts: '2026-12-23T19:00:00', count: 30, tss: 250 }],
    { interval: 'hourly', timeZone: WITA, rules: RULES, now: NOW });
  assert.deepEqual(hours.map((line) => line.text ?? line.time), ['Kamis, 24 Desember 2026', '07:00', 'Tidak ada data selama 3 jam', '03:00']);
  assert.deepEqual(hours[1].notes.map((note) => note.text), ['Jam ini belum selesai']);
  const days = tableLines([{ ts: '2026-12-23T16:00:00', count: 200, tss: 100 }, { ts: '2026-12-20T16:00:00', count: 720, tss: 90 }],
    { interval: 'daily', timeZone: WITA, now: NOW });
  assert.deepEqual(days.map((line) => line.text ?? line.time), ['Kam, 24 Des 2026', 'Tidak ada data selama 2 hari', 'Sen, 21 Des 2026']);
  assert.deepEqual(days[0].notes.map((note) => note.text), ['Hari ini belum selesai']);
});

test('the table names limits, marks values and spells the marks out', async () => {
  const HistoryTable = await load('HistoryTable');
  const html = await render(HistoryTable, {
    rows: [row('2026-12-23T16:02:00', { tss: 250 }), row('2026-12-23T16:00:00', { cod: 0, quality_flag: 'sensor_error', quality_fields: ',cod,' })],
    columns: ['ph', 'tss', 'cod'], rules: RULES, timeZone: WITA, zone: 'WITA', now: NOW,
  });
  assert.match(text(html), /Jam WITA .*TSS mg\/L batas 200 .*COD mg\/L batas 300/);
  assert.match(html, /bg-breach-soft[^>]*>250,00<\/span>(?:<!--.*?-->)*<span class="sr-only">, di luar baku mutu/);
  assert.match(html, /line-through[^>]*>0,00<\/span>(?:<!--.*?-->)*<span class="sr-only">, diragukan/);
  assert.match(text(html), /Nilai COD tidak berubah/);
  assert.doesNotMatch(text(html), /Valid|Anomali|Bacaan/);
  const averaged = await render(HistoryTable, { rows: [{ ts: '2026-12-22T16:00:00', count: 1720, tss: 1 }], columns: ['tss'], interval: 'daily', timeZone: WITA, now: NOW });
  assert.match(text(averaged), /Tanggal .*Bacaan .*Rab, 23 Des 2026 .*1\.720/);
});

test('the filters show counts, the days on screen and a wrong order', async () => {
  const HistoryFilters = await load('HistoryFilters');
  const props = {
    view: parseView({ only: 'breach' }), site: 'A', sites: [{ uid: 'A', name: 'IPAL A' }, { uid: 'B', name: 'IPAL B' }],
    dates: { from: '2026-12-18', to: '2026-12-24' }, today: '2026-12-24',
    counts: { all: 5012, breach: 12, flagged: 0, status: 4 }, choices: columnChoices({ ph: { rows: 1, zeros: 0 } }), columns: ['ph'],
  };
  const html = await render(HistoryFilters, props);
  assert.match(text(html), /5\.012 Semua bacaan 12 Di luar baku mutu 0 Diragukan 4 Kalibrasi, berhenti, rusak/);
  assert.match(html, /aria-pressed="true"[^>]*>(?:<!--.*?-->)*<span[^>]*>12</);
  assert.doesNotMatch(html, /type="date"/);
  assert.match(text(html), /Kolom 1 dari 1/);
  assert.match(text(await render(HistoryFilters, { ...props, counts: null })), /– Semua bacaan/); // unknown is not zero
  const custom = await render(HistoryFilters, { ...props, view: parseView({ period: 'custom', from: '2026-12-18', to: '2026-12-24' }) });
  assert.match(custom, /type="date"[^>]*max="2026-12-24"/);
});

test('the export reads every page once, in order, or fails as a whole', async () => {
  const all = Array.from({ length: 1730 }, (_, i) => row(new Date(NOW + i * 120000).toISOString()));
  const asked = [];
  const getData = async ({ page, per_page: per, order }) => {
    asked.push(page);
    assert.equal(order, 'asc');
    await new Promise((done) => setTimeout(done, page === 2 ? 15 : 1)); // pages come back out of order
    return { total: all.length, items: all.slice((page - 1) * per, page * per) };
  };
  const progress = [];
  const rows = await fetchAllRows(getData, { site_uid: 'A', page: 9 }, { onProgress: (done) => progress.push(done) });
  assert.deepEqual(rows.map((item) => item.ts), all.map((item) => item.ts));
  assert.deepEqual([...asked].sort(), [1, 2, 3, 4]);
  assert.equal(progress.at(-1), 1730);
  // A row stored meanwhile shifts the pages: the one at the seam is not doubled.
  const shifted = async (params) => (params.page === 1 ? getData(params) : { total: all.length, items: all.slice((params.page - 1) * 500 - 1, params.page * 500 - 1) });
  assert.equal(new Set((await fetchAllRows(shifted, {})).map((item) => item.ts)).size, (await fetchAllRows(shifted, {})).length);
  // One page fails: no file, no more requests, and no progress that would overwrite "Unduh Excel".
  const late = [];
  let requests = 0;
  const failing = async (params) => {
    requests += 1;
    if (params.page === 3) throw new Error('500');
    return { total: 20000, items: (await getData({ ...params, page: 1 })).items };
  };
  await assert.rejects(fetchAllRows(failing, {}, { onProgress: () => late.push(1) }));
  const [reported, sent] = [late.length, requests];
  await new Promise((done) => setTimeout(done, 60));
  assert.deepEqual([late.length, requests], [reported, sent]);
  await assert.rejects(fetchAllRows(async () => ({ total: 100001, items: [] }), {}), ExportTooLarge);
});

test('the Excel file has real dates on the site clock and says what it holds', () => {
  const options = {
    site: { uid: 'A-LOG', name: 'IPAL A', company_name: 'PT A' }, dates: { from: '2026-12-18', to: '2026-12-24' },
    interval: 'raw', only: '', columns: ['ph', 'tss', 'debit'], rules: RULES, timeZone: WITA, now: NOW,
  };
  const book = buildWorkbook([
    row('2026-12-23T16:00:13', { tss: 250 }), row('2026-12-23T16:02:00', { ph: null, tss: null, debit: null, op_status: -2 }),
  ], options);
  // Through a real file and back.
  const read = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { cellNF: true });
  const [data, info] = read.SheetNames.map((name) => read.Sheets[name]);
  const table = XLSX.utils.sheet_to_json(data, { header: 1, raw: false });
  assert.deepEqual(table[0], ['Waktu (WITA)', 'pH', 'TSS (mg/L)', 'Debit (m³/menit)', 'Keterangan']);
  assert.equal(table[1][0], '24/12/2026 00:00:13');
  assert.equal(data.A2.t, 'n');      // a date, not text
  assert.equal(data.C2.v, 250);      // a number, not "250,00"
  assert.equal(data.E2.v, 'TSS di luar baku mutu');
  assert.equal(data.E3.v, 'Kalibrasi');
  assert.equal(data.C3?.v, undefined);
  const facts = Object.fromEntries(XLSX.utils.sheet_to_json(info, { header: 1, raw: false }));
  assert.equal(facts.Periode, '18–24 Des 2026');
  assert.equal(facts['Zona waktu'], 'WITA');
  assert.equal(facts['Baku mutu pH'], '6–9');
  assert.equal(facts['Baku mutu TSS'], '200 mg/L');
  assert.equal(facts['Baku mutu Debit'], 'tidak ada');
  assert.equal(facts['Jumlah baris'], '2');
  assert.equal(facts.Diunduh, '24/12/2026 07:30');
  assert.equal(exportFileName(options), 'sparing-A-LOG-2026-12-18_2026-12-24.xlsx');
  assert.equal(exportFileName({ ...options, interval: 'daily', only: 'breach' }), 'sparing-A-LOG-2026-12-18_2026-12-24-per-hari-di-luar-baku-mutu.xlsx');
});

test('the page offers only the sites of the account, also when the server lists more', async () => {
  const kept = {}; // the signed-in account, as the app keeps it
  globalThis.localStorage = { getItem: (key) => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; }, removeItem: (key) => { delete kept[key]; } };
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/History/Index.vue');
  globalThis.__historySites = ['A-LOG', 'B-LOG', 'C-LOG'].map((uid) => ({ uid, name: uid, timezone: WITA }));
  const open = async (user, query = {}) => {
    localStorage.setItem('user', JSON.stringify(user));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/history', component: page }] });
    await router.push({ path: '/history', query });
    let state;
    const app = createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } });
    await renderToString(app.use(router));
    await state.loadSites();
    return { sites: state.sites.value.map((site) => site.uid), asks: state.params.value?.site_uid ?? null, loaded: state.sitesLoaded.value };
  };
  assert.deepEqual(await open({ role: 'admin', sites: [] }), { sites: ['A-LOG', 'B-LOG', 'C-LOG'], asks: 'A-LOG', loaded: true });
  assert.deepEqual(await open({ role: 'viewer', sites: ['B-LOG'] }, { site: 'C-LOG' }), { sites: ['B-LOG'], asks: 'B-LOG', loaded: true });
  for (const role of ['viewer', 'operator']) {
    assert.deepEqual(await open({ role, sites: [] }, { site: 'C-LOG' }), { sites: [], asks: null, loaded: true });
  }
});
