import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';
import {
  asRule, axisTicks, cellLevel, changeText, chosenParameter, dayPattern, momentText, parameters, parseView, patternText,
  percentText, periodCells, receivedText, unfittedText, verdictText, viewQuery,
} from '../resources/js/Utils/analytics.js';
import { buildPdf, buildWorkbook, fileName } from '../resources/js/Utils/analyticsExport.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real account check and router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => ({
    getSites: async () => globalThis.__sites, getPeriodAnalysis: (...asked) => globalThis.__analysis(...asked),
  });`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
};
const standIns = {
  name: 'analytics-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0analytics:${name}` : null;
  },
  load: (id) => (id.startsWith('\0analytics:') ? STAND_INS[id.slice(11)] : null),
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
const routes = [{ path: '/analytics', component: { render: () => null } }, { path: '/history', component: { render: () => null } }, { path: '/loggers', component: { render: () => null } }];
const render = async (component, props) => {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/analytics');
  return renderToString(createSSRApp({ render: () => h(component, props) }).use(router));
};

const WITA = 'Asia/Makassar';
const dates = { from: '2026-12-22', to: '2026-12-24' };
const FIGURE = {
  zeros: 0, doubtful: 0, breach: 0, limit_min: null, limit_max: null, median: 100, p5: 90, p95: 110,
  min: { value: 80, ts: '2026-12-21T20:00:00' }, max: { value: 250, ts: '2026-12-22T21:04:00' }, before: { avg: null, count: 0, breach: 0 },
};
// 22 Dec 00:00 WITA to 24 Dec 07:30 WITA; the server answers in UTC without a zone.
const analysis = {
  date_from: '2026-12-21T16:00:00+00:00', date_to: '2026-12-23T23:30:00+00:00', due_from: '2026-12-21T16:00:00+00:00',
  expected_per_hour: 30, expected: 1665, received: 118,
  fields: {
    ph: { ...FIGURE, count: 118, avg: 7.1, limit_min: 6, limit_max: 9 },
    tss: { ...FIGURE, count: 118, doubtful: 2, breach: 20, avg: 135, limit_max: 200, before: { avg: 100, count: 100, breach: 0 } },
    debit: { ...FIGURE, count: 118, avg: 12, volume_m3: 2.88 },
    cod: { ...FIGURE, count: 118, zeros: 118, avg: 0, limit_max: 300 },
  },
  hours: [
    { ts: '2026-12-21T16:00:00', received: 30, ph: [7, 6.9, 7.1, 30, 0], tss: [100, 90, 110, 30, 0], debit: [12, 11, 13, 30, 0], volume: 0.72 },
    { ts: '2026-12-22T15:00:00', received: 28, ph: [7, 6.9, 7.1, 28, 0], tss: [100, 90, 110, 28, 0], debit: [12, 11, 13, 28, 0], volume: 0.7 }, // 23:00
    { ts: '2026-12-22T21:00:00', received: 30, ph: [7, 6.9, 7.1, 30, 0], tss: [220, 150, 250, 20, 20], debit: [12, 11, 13, 30, 0], volume: 0.72 },
    { ts: '2026-12-22T22:00:00', received: 30, ph: [7, 6.9, 7.1, 30, 0], tss: [100, 90, 110, 40, 0], debit: [12, 11, 13, 30, 0], volume: 0.74 },
  ],
};
const period = { dates, timeZone: WITA };

test('the view survives a trip through the URL and ignores nonsense', () => {
  const query = { site: 'A-LOG', period: 'custom', from: '2026-12-01', to: '2026-12-05', param: 'nh3n' };
  assert.deepEqual(viewQuery(parseView(query)), query);
  assert.deepEqual(parseView({}), { site: '', period: '7d', from: '', to: '', param: '' });
  assert.deepEqual(viewQuery(parseView({})), {});
  assert.equal(parseView({ param: '<b>' }).param, '');
  assert.equal(parseView({ param: ['tss'] }).param, '');
  // The server refuses more than 92 days.
  assert.equal(parseView({ period: 'custom', from: '2026-09-24', to: '2026-12-24' }).period, 'custom');
  assert.equal(parseView({ period: 'custom', from: '2026-09-23', to: '2026-12-24' }).period, '7d');
});

test('days run on the site clock and hold every hour of theirs', () => {
  const days = periodCells(analysis, 'tss', { ...period, step: 'day' });
  assert.deepEqual(days.map((day) => [day.date, day.count, day.breach, day.min, day.max]), [
    ['2026-12-22', 58, 0, 90, 110], ['2026-12-23', 60, 20, 90, 250], ['2026-12-24', 0, 0, null, null]]);
  // Weighted by readings, not the mean of hourly means.
  assert.equal(days[1].avg, 140);
  assert.ok(Math.abs(days[1].volume - 1.46) < 1e-9);
  assert.equal(days[2].volume, null);
  assert.deepEqual(days.map((day) => [day.received, day.expected, day.running]), [[58, 720, false], [60, 720, false], [0, 225, true]]);
  const hours = periodCells(analysis, 'tss', { ...period, step: 'hour' });
  assert.equal(hours.length, 72);
  assert.deepEqual([hours[29].label, hours[29].breach], ['Rab, 23 Des 2026, 05:00–06:00', 20]);
  assert.deepEqual([hours[55].running, hours[56].future, hours[55].future], [true, true, false]);
  // Nothing is due from before the site existed.
  const late = periodCells({ ...analysis, due_from: '2026-12-22T22:00:00+00:00' }, 'tss', { ...period, step: 'day' });
  assert.deepEqual(late.map((day) => day.expected), [0, 540, 225]);
});

test('a box says how much was outside, or that nobody could tell', () => {
  const level = (count, breach, over = {}, judged = true) => cellLevel({ count, breach, ...over }, judged);
  assert.deepEqual([level(100, 0), level(100, 9), level(100, 10), level(100, 50), level(0, 0), level(0, 0, { future: true }), level(100, 0, {}, false)],
    ['fine', 'some', 'many', 'most', 'none', 'future', 'data']);
});

test('sensors that only send 0 are left out, and the worst parameter opens first', () => {
  const { shown, unfitted } = parameters(analysis);
  assert.deepEqual([shown, unfitted], [['ph', 'tss', 'debit'], ['cod']]);
  assert.equal(unfittedText(unfitted), 'COD selalu 0, jadi tidak ditampilkan.');
  assert.equal(chosenParameter(analysis, shown, ''), 'tss');
  assert.equal(chosenParameter(analysis, shown, 'debit'), 'debit');
  assert.equal(chosenParameter(analysis, shown, 'cod'), 'tss');
  assert.deepEqual(parameters(null), { shown: [], unfitted: [] });
});

test('sentences claim no more than the figures hold', () => {
  const days = periodCells(analysis, 'tss', { ...period, step: 'day' });
  const { tss, ph, debit } = analysis.fields;
  assert.equal(verdictText(tss, 'tss', days), '20 dari 118 bacaan (16,9%) di luar baku mutu, pada 23 Des.');
  assert.equal(verdictText(tss, 'tss', days.slice(1, 2)), '20 dari 118 bacaan (16,9%) di luar baku mutu.');
  assert.equal(verdictText(ph, 'ph', days), 'Semua 118 bacaan berada di dalam baku mutu.');
  assert.equal(verdictText(debit, 'debit', days), 'Lokasi ini belum punya baku mutu yang aktif untuk Debit.');
  assert.match(verdictText({ ...tss, count: 0 }, 'tss', days), /^Tidak ada bacaan TSS/);
  const many = Array.from({ length: 5 }, (_, i) => ({ breach: i ? 3 : 0, count: 9, day: `${i} Des` }));
  assert.match(verdictText(tss, 'tss', many), /pada 4 dari 5 hari\.$/);
  assert.deepEqual([percentText(1, 20000), percentText(19999, 20000), percentText(0, 5), percentText(5, 5), percentText(9, 5), percentText(1, 0)],
    ['kurang dari 0,1%', 'lebih dari 99,9%', '0%', '100%', '100%', '—']);
  assert.equal(receivedText(analysis), '118 bacaan diterima, 7,1% dari yang seharusnya.');
  assert.equal(receivedText({ received: 5, expected: 0 }), '5 bacaan diterima.');
  assert.equal(momentText('2026-12-22T21:04:00', WITA), '23 Des 2026, 05:04');
});

test('the comparison needs a fair stretch before, and pH is not a percentage', () => {
  const { tss } = analysis.fields;
  assert.equal(changeText(tss, 'tss', dates, 'custom'), 'Naik 35% dari 3 hari sebelumnya');
  assert.equal(changeText({ ...tss, avg: 99.5 }, 'tss', dates, 'today'), 'Hampir sama dengan kemarin pada jam yang sama');
  assert.equal(changeText({ ...tss, before: { avg: 100, count: 58 } }, 'tss', dates, 'custom'), '');
  assert.equal(changeText({ ...tss, before: { avg: null, count: 0 } }, 'tss', dates, 'custom'), '');
  assert.equal(changeText({ ...tss, before: { avg: 0, count: 100 } }, 'tss', dates, 'custom'), '');
  const ph = { avg: 7.1, count: 10, before: { avg: 7.45, count: 10 } };
  assert.equal(changeText(ph, 'ph', { from: '2026-12-22', to: '2026-12-22' }, 'custom'), 'Turun 0,35 dari hari sebelumnya');
});

test('the usual day is told by the site clock, and only with enough hours', () => {
  const cells = dayPattern(analysis, 'tss', WITA);
  assert.deepEqual(cells.filter((cell) => cell.count).map((cell) => [cell.hour, cell.count]), [[0, 30], [5, 20], [6, 40], [23, 28]]);
  assert.equal(patternText(cells, 'tss'), '');
  const full = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 30, breach: hour === 5 ? 7 : 0, avg: hour === 5 ? 180 : 100 + hour }));
  assert.equal(patternText(full, 'tss'),
    'Rata-rata tertinggi pukul 05:00–06:00 (180,00 mg/L), terendah pukul 00:00–01:00 (100,00 mg/L). Di luar baku mutu paling banyak pukul 05:00–06:00: 7 bacaan.');
  assert.equal(patternText(full.map((cell) => ({ ...cell, avg: 100, breach: 0 })), 'tss'), 'Rata-ratanya hampir sama sepanjang hari.');
});

test('labels under a chart: days, or hours when it shows one day', () => {
  assert.deepEqual(axisTicks(periodCells(analysis, 'tss', { ...period, step: 'hour' })).map((tick) => [tick.at, tick.text]), [[0, '22 Des'], [24, '23 Des'], [48, '24 Des']]);
  const one = { dates: { from: '2026-12-23', to: '2026-12-23' }, timeZone: WITA };
  assert.deepEqual(axisTicks(periodCells(analysis, 'tss', { ...one, step: 'hour' })).map((tick) => tick.text).slice(0, 3), ['00:00', '03:00', '06:00']);
  assert.equal(axisTicks(dayPattern(analysis, 'tss', WITA)).length, 8);
});

test('the chart leaves holes, colours what is outside, and says when the limit is far off', async () => {
  const RangeChart = await load('Components/Analytics/RangeChart');
  const cells = periodCells(analysis, 'tss', { ...period, step: 'hour' });
  const html = await render(RangeChart, { cells, field: 'tss', rule: asRule(analysis.fields.tss), label: 'Grafik TSS' });
  assert.match(text(html), /Rata-rata Terendah sampai tertinggi Di luar baku mutu Batas 200/);
  // Hours 0 and 23 stand alone, 29 and 30 are one line.
  assert.equal(html.match(/<circle/g).length, 2);
  assert.equal(html.match(/stroke="#0E7C86" stroke-width="2" stroke-linejoin/g).length, 1);
  assert.equal(html.match(/<path d="M[^M"]*" fill="none"/g).length, 1);
  assert.match(html, /clip-path="url\(#range-chart-\d+\)"/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
  const far = await render(RangeChart, { cells, field: 'tss', rule: { danger_max: 5000 }, label: 'x' });
  assert.match(text(far), /Batas 5\.000, jauh dari nilai yang tercatat/);
  assert.doesNotMatch(await render(RangeChart, { cells: cells.map((cell) => ({ ...cell, count: 0 })), field: 'tss', label: 'x' }), /NaN|Infinity/);
  // A sensor stuck on one value still gets a scale.
  assert.doesNotMatch(await render(RangeChart, { cells: cells.map((cell) => ({ ...cell, count: 1, avg: 0, min: 0, max: 0 })), field: 'debit', label: 'x' }), /NaN|Infinity/);
});

test('the table names missing data and links a day to its readings', async () => {
  const StepTable = await load('Components/Analytics/StepTable');
  const props = { cells: periodCells(analysis, 'tss', { ...period, step: 'day' }), figure: analysis.fields.tss, site: 'A-LOG', label: 'TSS per hari' };
  const html = await render(StepTable, props);
  assert.match(text(html), /Kam, 24 Des belum selesai Tidak ada data .*Rab, 23 Des .*140,00 .*20 bacaan \(33,3%\) .*8,3% .*Sel, 22 Des/);
  assert.match(html, /href="\/history\?site=A-LOG&amp;period=custom&amp;from=2026-12-23&amp;to=2026-12-23&amp;only=breach"/);
  assert.doesNotMatch(text(html), /Volume/);
  const flow = await render(StepTable, { ...props, cells: periodCells(analysis, 'debit', { ...period, step: 'day' }), figure: analysis.fields.debit });
  assert.match(text(flow), /Volume \(m³\)/);
  assert.doesNotMatch(text(flow), /Di luar baku mutu/); // no limit: no verdict
});

test('the page shows the account its own sites and the whole answer', async () => {
  const kept = {};
  globalThis.localStorage = { getItem: (name) => kept[name] ?? null, setItem: (name, value) => { kept[name] = value; }, removeItem: (name) => { delete kept[name]; } };
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Analytics/Index.vue');
  globalThis.__sites = ['A-LOG', 'B-LOG'].map((uid) => ({ uid, name: `IPAL ${uid}`, timezone: WITA }));
  const asked = [];
  globalThis.__analysis = async (uid, params) => { asked.push([uid, params]); return analysis; };
  const open = async (user, query) => {
    localStorage.setItem('user', JSON.stringify(user));
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push({ path: '/analytics', query });
    let state;
    const app = createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } });
    await renderToString(app.use(router));
    await state.loadSites();
    if (state.site.value) await state.load();
    // Draw the page with the state it reached.
    const drawn = createSSRApp({ ...page, setup: () => state }).use(router);
    return { state, html: text(await renderToString(drawn)) };
  };
  const query = { period: 'custom', from: dates.from, to: dates.to };
  const { html } = await open({ role: 'viewer', sites: ['B-LOG'] }, { ...query, site: 'A-LOG' });
  assert.deepEqual(asked, [['B-LOG', { date_from: '2026-12-21T16:00:00.000Z', date_to: '2026-12-24T16:00:00.000Z' }]]);
  assert.doesNotMatch(html, /IPAL A-LOG/);
  assert.match(html, /22–24 Des 2026 , jam WITA\. 118 bacaan diterima, 7,1% dari yang seharusnya\..*COD selalu 0/);
  assert.match(html, /TSS, rata-rata 135,00 mg\/L batas 200 16,9% di luar baku mutu/);
  assert.match(html, /TSS per jam 20 dari 118 bacaan \(16,9%\) di luar baku mutu, pada 23 Des\./);
  assert.match(html, /Tertinggi 250,00 mg\/L 23 Des 2026, 05:04 .*Jumlah bacaan 118 2 lagi diragukan/);
  for (const role of ['viewer', 'operator']) {
    const none = await open({ role, sites: [] }, query);
    assert.match(none.html, /Belum ada lokasi yang bisa dilihat akun ini/);
  }
  assert.equal(asked.length, 1);
  // A failure is said, and figures of another period do not stand in.
  globalThis.__analysis = async () => { throw new Error('500'); };
  const failed = await open({ role: 'admin', sites: [] }, query);
  assert.match(failed.html, /Analisis belum bisa dimuat\. Muat ulang untuk mencoba lagi\./);
  assert.doesNotMatch(failed.html, /TSS/);
  globalThis.__analysis = async () => ({ ...analysis, received: 0, fields: {}, hours: [] });
  assert.match((await open({ role: 'admin', sites: [] }, query)).html, /Server tidak menyimpan bacaan dari lokasi ini pada periode ini/);
});

const options = {
  analysis, fields: ['ph', 'tss', 'debit'], site: { uid: 'A-LOG', name: 'IPAL A', company_name: 'PT A' },
  dates, period: 'custom', timeZone: WITA, now: Date.parse('2026-12-23T23:30:00Z'),
};

test('the Excel file holds the whole period as numbers and dates', () => {
  const read = XLSX.read(XLSX.write(buildWorkbook(options), { type: 'buffer', bookType: 'xlsx' }), { cellNF: true });
  assert.deepEqual(read.SheetNames, ['Ringkasan', 'Per hari', 'Per jam', 'Keterangan']);
  const rows = (name) => XLSX.utils.sheet_to_json(read.Sheets[name], { header: 1, raw: false });
  const summary = Object.fromEntries(rows('Ringkasan')[0].map((name, i) => [name, rows('Ringkasan')[2][i]]));
  assert.deepEqual([summary.Parameter, summary['Baku mutu'], summary['Di luar baku mutu'], summary['Waktu tertinggi (WITA)']], ['TSS', '200', '20', '23/12/2026 05:04']);
  const [head, , second] = rows('Per hari');
  const day = Object.fromEntries(head.map((name, i) => [name, second[i]]));
  assert.deepEqual([day.Tanggal, day['Rata-rata TSS (mg/L)'], day['TSS di luar baku mutu'], day['Bacaan diterima'], day['Bacaan seharusnya']], ['23/12/2026', '140', '20', '60', '720']);
  assert.ok(!head.includes('Debit di luar baku mutu'));
  assert.equal(read.Sheets['Per hari'].B2.t, 'n');
  assert.equal(rows('Per jam').length, 1 + 56); // up to the hour still running
  assert.equal(Object.fromEntries(rows('Keterangan')).Diunduh, '24/12/2026 07:30');
  assert.equal(fileName(options, 'pdf'), 'sparing-analisis-A-LOG-2026-12-22_2026-12-24.pdf');
});

test('the PDF uses only signs its fonts have', () => {
  const nh3n = { ...analysis.fields.ph };
  const pdf = buildPdf({ ...options, fields: [...options.fields, 'nh3n'], analysis: { ...analysis, fields: { ...analysis.fields, nh3n } } });
  const raw = Buffer.from(pdf.output('arraybuffer')).toString('latin1');
  assert.match(raw, /\(NH3-N/);
  assert.match(raw, /22\S{1,4}24 Des 2026, jam WITA/);
  assert.match(raw, /20 dari 118 bacaan/);
  assert.equal(pdf.getNumberOfPages(), 1);
});
