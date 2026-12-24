import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { bandSummary, clockText, lastData, lostText, readingLevel, readingNote, shownFields, siteGroups, siteReasons } from '../resources/js/Utils/overview.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => globalThis.__api;`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
};
const standIns = {
  name: 'overview-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0overview:${name}` : null;
  },
  load: (id) => (id.startsWith('\0overview:') ? STAND_INS[id.slice(10)] : null),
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

const now = Date.parse('2026-12-24T09:10:00Z');   // 16:10 WIB
const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
const DAY = 1440;
const RULES = {
  ph: { warning_min: 6.5, warning_max: 8.5, danger_min: 6, danger_max: 9 },
  tss: { warning_min: null, warning_max: 150, danger_min: null, danger_max: 200 },
};
const sensor = (field, value, values = {}) => ({ field, state: 'ok', text: 'Terbaca normal', hint: null, value, ts: ago(8), rule: RULES[field] ?? null, outside_today: 0, ...values });
const absent = (field) => sensor(field, null, { state: 'not_installed', text: 'Tidak terpasang' });
const finding = (code, severity, title) => ({ code, severity, title });
const site = (uid, values = {}) => ({
  uid, name: `IPAL ${uid}`, company_name: 'PT A', timezone: 'Asia/Jakarta', created_at: ago(90 * DAY), last_data_at: ago(8), silent: null,
  logger: { state: 'normal', since: null, last_heartbeat_at: ago(1), findings: [] },
  sensors: [sensor('ph', 7.2), sensor('tss', 40), absent('cod'), sensor('debit', 1.2)],
  today: { pct: 100, actual: 480, expected: 480, missing: 0, late: 0, waiting: 5, marked: 0, expected_total: 720 }, ...values,
});
const down = (uid, days, values = {}) => site(uid, {
  last_data_at: ago(days * DAY), silent: 'Logger mati sejak 10 Des 19:07 WIB', today: { pct: 0, actual: 0, expected: 480, missing: 0, late: 480, waiting: 0, marked: 0, expected_total: 720 },
  logger: { state: 'down', since: ago(days * DAY), last_heartbeat_at: ago(days * DAY), findings: [finding('down', 'danger', 'Tidak melapor sejak 10 Des 19:07 WIB.')] },
  sensors: [sensor('ph', 4.6, { state: 'unknown', text: 'Tidak diketahui' }), sensor('nh3n', 1, { state: 'unknown' })], ...values,
});
const states = (sites) => Object.fromEntries(siteGroups(sites, now).map((group) => [group.key, group.rows.map((row) => row.uid)]));

test('a reading is judged only when it is recent, trusted and has a limit', () => {
  assert.deepEqual([7.2, 6.3, 8.7, 5.9, 9.2].map((value) => readingLevel(sensor('ph', value))), ['inside', 'near', 'near', 'outside', 'outside']);
  assert.deepEqual([sensor('debit', 3), sensor('tss', 900, { state: 'unknown' }), sensor('tss', 900, { state: 'problem' }), sensor('tss', null), absent('tss'), null].map(readingLevel), [null, null, null, null, null, null]);
  const notes = [sensor('ph', 6.3), sensor('ph', 8.7), sensor('ph', 5.9), sensor('tss', 231), sensor('tss', 20), sensor('debit', 0, { state: 'idle' }), sensor('tss', 0, { state: 'idle' }), sensor('ph', 7, { state: 'problem' }), sensor('ph', 7, { state: 'unknown' }), absent('cod')];
  assert.deepEqual(notes.map((item) => readingNote(item).replace('\u00a0', ' ')),
    ['mendekati batas 6', 'mendekati batas 9', 'di bawah batas 6', 'melewati batas 200', '', 'tidak ada aliran', 'tidak mengukur', 'periksa sensor', '', 'tanpa sensor']);
});

test('sites are sorted by what they need, the long silent ones last', () => {
  assert.deepEqual(states([
    site('OK'), site('NEAR', { sensors: [sensor('tss', 182)] }), site('OUT', { sensors: [sensor('tss', 231, { outside_today: 3 })] }), down('OLD', 194), down('LATER', 14), down('NOW', 2),
    site('EARLIER', { sensors: [sensor('tss', 40, { outside_today: 12 })] }), site('STUCK', { sensors: [sensor('ph', 7, { state: 'problem', text: 'Nilai tidak berubah selama 13 jam' })] }),
  ]), { act: ['NOW', 'OUT'], watch: ['EARLIER', 'NEAR', 'STUCK'], ok: ['OK'], gone: ['LATER', 'OLD'] });
  // Readings that stopped while the logger still reports are no old news, however long ago.
  assert.deepEqual(states([site('A', { last_data_at: ago(9 * DAY), silent: 'Logger hidup, tetapi datanya belum terkirim sejak 15 Des 16:10 WIB' })]), { act: ['A'] });
  // A site registered today has never sent anything; one registered long ago is given up on.
  const never = (days) => down('N', days, { last_data_at: null, silent: null, sensors: [], created_at: ago(days * DAY), logger: { state: 'down', since: null, last_heartbeat_at: null, findings: [finding('down', 'danger', 'x')] } });
  assert.deepEqual([states([never(1)]), states([never(30)])], [{ act: ['N'] }, { gone: ['N'] }]);
  assert.deepEqual([states([]), states(null)], [{}, {}]);
});

test('a reason is said once and leads to the page that says more', () => {
  const words = (values) => siteReasons(site('A', values)).map((reason) => [reason.level, reason.text, reason.to.path]);
  assert.deepEqual(words({}), []);
  assert.deepEqual(words({
    logger: { state: 'attention', findings: [finding('unstable_power', 'warning', 'Logger 4× mati mendadak dalam 24 jam.'), finding('sensor', 'warning', 'Sensor pH gagal dibaca sejak 12:00 WIB.')] },
    sensors: [sensor('ph', 7, { state: 'problem', text: 'Gagal dibaca sejak 12:00 WIB' }), sensor('tss', 40, { outside_today: 1204 })],
  }), [['watch', 'Logger 4× mati mendadak dalam 24 jam', '/loggers'], ['watch', 'pH: gagal dibaca sejak 12:00 WIB', '/dashboard'], ['watch', 'TSS di luar baku mutu pada 1.204 bacaan hari ini', '/alarms']]);
  // Silence is explained by the logger's own finding when there is one.
  const silent = 'Logger hidup, tetapi datanya belum terkirim sejak 13:26 WIB';
  const refused = finding('rejected', 'danger', 'Server menolak data.');
  assert.deepEqual(words({ silent, logger: { state: 'problem', findings: [refused] } }), [['act', 'Server menolak data', '/loggers']]);
  assert.deepEqual(words({ silent, logger: { state: 'attention', findings: [finding('device_temp', 'warning', 'Logger terlalu panas.')] } }).map(([level, text]) => [level, text]), [['act', silent], ['watch', 'Logger terlalu panas']]);
  assert.deepEqual(words({ logger: { state: 'unknown', findings: [] } }), [['watch', 'Kondisi logger belum bisa ditentukan', '/loggers']]);
  assert.deepEqual(siteReasons(site('A', { sensors: [sensor('tss', 40, { outside_today: 1 })] }))[0].to.query, { status: 'all', site: 'A', kind: 'compliance' });
});

test('the band names the sites and never calls silence normal', () => {
  const band = (...sites) => { const { title, tone, detail, sending, outside } = bandSummary(siteGroups(sites, now)); return [tone, title, detail, `${sending.value}/${sending.total}`, outside.value, outside.sites]; };
  const near = (uid) => site(uid, { sensors: [sensor('tss', 182)] });
  assert.deepEqual(band(site('A'), site('B')), ['ok', 'Semua lokasi normal', '', '2/2', 0, 0]);
  assert.deepEqual(band(site('A'), down('B', 30)), ['ok', 'Lokasi yang mengirim data normal', 'Selain itu, 1 lokasi sudah lebih dari 7 hari tidak mengirim data.', '1/2', 0, 0]);
  assert.deepEqual(band(near('A'), near('B'), near('C'), near('D')).slice(0, 3), ['watch', '4 lokasi perlu diperhatikan', 'IPAL A, IPAL B dan 2 lainnya.']);
  assert.deepEqual(band(site('A', { sensors: [sensor('tss', 231, { outside_today: 3 }), sensor('ph', 5, { outside_today: 2 })] }), near('B'), down('C', 30), down('D', 1)),
    ['act', '2 lokasi perlu ditangani', 'IPAL A dan IPAL D. Selain itu, 1 lokasi perlu diperhatikan dan 1 lokasi sudah lebih dari 7 hari tidak mengirim data.', '2/4', 5, 1]);
  assert.deepEqual(band(down('A', 30)).slice(0, 2), ['idle', 'Tidak ada lokasi yang mengirim data']);
});

test('columns, times and lost readings are told in the site’s own terms', () => {
  assert.deepEqual(shownFields(siteGroups([site('A'), down('B', 30)], now)), ['ph', 'tss', 'debit']);   // NH₃-N only where nobody looks any more
  assert.deepEqual(lastData(site('A', { timezone: 'Asia/Makassar' }), now), { clock: '17:02 WITA', ago: '8 menit lalu' });
  assert.deepEqual(lastData(site('A', { last_data_at: ago(17 * 60) }), now), { clock: '23 Des 23:10 WIB', ago: '17 jam lalu' });
  assert.deepEqual([lastData(site('A', { last_data_at: ago(0) }), now).ago, lastData(site('A', { last_data_at: null }), now).clock], ['baru saja', 'Belum ada']);
  assert.equal(clockText('2026-12-24T09:10:00+00:00', 'Asia/Jakarta', now), '16:10 WIB');
  assert.deepEqual([lostText({ missing: 62, late: 0, marked: 18 }), lostText({ missing: 0, late: 1085, marked: 0 }), lostText(site('A').today), lostText(null)], ['62 hilang, 18 kalibrasi/berhenti', '1.085 belum diterima', '', '']);
});

const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
async function open(getOverview) {
  globalThis.__api = { getOverview };
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Overview/Index.vue');
  const router = createRouter({ history: createMemoryHistory(), routes: ['/overview', '/dashboard', '/loggers', '/alarms', '/sites'].map((path) => ({ path, component: { render: () => null } })) });
  await router.push('/overview');
  let state;
  await renderToString(createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } }).use(router));
  const html = () => renderToString(createSSRApp({ ...page, setup: () => state }).use(router));
  return { state, html, words: async () => text(await html()) };
}

test('the page shows each site once, with links to its pages', async () => {
  const sites = [site('A'), site('B', { name: 'IPAL <b>B</b>', sensors: [sensor('tss', 231, { outside_today: 3 }), sensor('nh3n', 0.4)] }), down('C', 20)];
  const { state, html, words } = await open(async () => ({ generated_at: ago(0), sites }));
  assert.match(await html(), /aria-label="Memuat kondisi lokasi"/);
  await state.load();
  state.now.value = now;
  const page = await words();
  assert.match(page, /1 lokasi perlu ditangani IPAL <b>B<\/b>\. Selain itu, 1 lokasi sudah lebih dari 7 hari tidak mengirim data\. .*Mengirim data 2 dari 3 lokasi 960 bacaan masuk hari ini Di luar baku mutu hari ini 3 nilai di 1 lokasi/);
  assert.match(page, /Lokasi pH TSS mg\/L NH₃-N mg\/L Debit m³\/menit Kelengkapan hari ini Data terakhir Perlu ditangani \(1\) IPAL <b>B<\/b> PT A .*TSS 231 mg\/L melewati batas.200 .*TSS di luar baku mutu pada 3 bacaan hari ini Normal \(1\) IPAL A .*pH 7,20 .*NH₃-N tanpa sensor .*100% .*16:02 WIB 8 menit lalu Lebih dari 7 hari tidak mengirim data \(1\) IPAL C Data terakhir 4 Des 16:10 WIB 20 hari/);
  assert.doesNotMatch(page, /4,6/);   // the last reading of a logger that died weeks ago is no reading
  const links = [...(await html()).matchAll(/href="([^"]+)"/g)].map(([, href]) => href.replace(/&amp;/g, '&'));
  assert.deepEqual(links, ['/dashboard?site=B', '/alarms?status=all&site=B&kind=compliance', '/dashboard?site=A', '/loggers?logger=C', '/sites']);
});

test('a failed refresh keeps the last figures and says how old they are', async () => {
  let answer = async () => { throw new Error('offline'); };
  const { state, words } = await open(() => answer());
  await state.load();
  assert.match(await words(), /Kondisi lokasi belum bisa dimuat\. Dicoba lagi tiap menit\./);
  answer = async () => ({ generated_at: new Date().toISOString(), sites: [site('A')] });
  await state.load();
  assert.match(await words(), /Diperbarui \d\d:\d\d WIB, otomatis tiap menit/);
  answer = async () => { throw new Error('offline'); };
  await state.load();
  assert.match(await words(), /Belum bisa diperbarui\. Yang tampil adalah keadaan pukul \d\d:\d\d WIB\. Dicoba lagi tiap menit\. .*IPAL A/);
  answer = async () => ({ generated_at: new Date().toISOString(), sites: [] });
  await state.load();
  assert.match(await words(), /Belum ada lokasi yang dipantau\. Tambahkan di halaman Lokasi/);
});
