import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  allDefault, hasPoint, isSilent, limitChanges, limitError, limitRows, limitWords, mapLink, parsePoint, pointText, readNumber,
  sentText, siteErrors, siteForm, sitePayload, sortSites,
} from '../resources/js/Utils/sites.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real account check and router; only the server, the frame and the map are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => globalThis.__api;`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
  SiteMap: `import { h } from 'vue'; export default { props: ['sites'], render() { return h('div', 'PETA ' + this.sites.length); } };`,
};
const standIns = {
  name: 'site-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0site:${name}` : null;
  },
  load: (id) => (id.startsWith('\0site:') ? STAND_INS[id.slice(6)] : null),
};

test.before(async () => {
  const kept = {};
  globalThis.localStorage = { getItem: (name) => kept[name] ?? null, setItem: (name, value) => { kept[name] = value; }, removeItem: (name) => { delete kept[name]; } };
  const [{ default: vue }, { createServer }] = await Promise.all([import('@vitejs/plugin-vue'), import('vite')]);
  vite = await createServer({
    appType: 'custom', configFile: false, logLevel: 'silent', plugins: [standIns, vue()],
    resolve: { alias: { '@': resolve(projectRoot, 'resources/js') } },
    root: projectRoot, server: { middlewareMode: true },
  });
});
test.after(async () => { await vite?.close(); });

const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const routes = ['/sites', '/dashboard', '/history', '/reports', '/loggers'].map((path) => ({ path, component: { render: () => null } }));

const now = Date.parse('2026-12-24T06:00:00Z');
const site = (uid, values = {}) => ({
  uid, name: `IPAL ${uid}`, company_name: 'PT A', lat: -0.5, lon: 110.25, timezone: 'Asia/Jakarta', is_active: true, last_ingest_at: '2026-12-24T05:30:00', ...values,
});
const rule = (field, danger_min, danger_max, warning_min, warning_max, values = {}) => ({
  id: field.length, field, danger_min, danger_max, warning_min, warning_max, is_active: true, is_default: true, ...values,
});
const RULES = [rule('ph', 6, 9, 6.5, 8.5), rule('tss', null, 200, null, 150), rule('noise', null, 70, null, 60)];

test('the list is by name, with the sites no longer watched last', () => {
  const list = [site('c', { name: 'IPAL10' }), site('a', { name: 'kolam', is_active: false }), site('b', { name: 'IPAL 09' }), site('d', { name: 'IPAL4' })];
  assert.deepEqual(sortSites(list).map((item) => item.name), ['IPAL 09', 'IPAL4', 'IPAL10', 'kolam']);
});

test('a site says when its logger last sent, and stands out after a day', () => {
  assert.equal(sentText(site('a'), now), 'Kiriman terakhir 30 menit lalu');
  assert.equal(sentText(site('a', { last_ingest_at: '2026-12-24T06:00:00' }), now), 'Baru saja mengirim data');
  assert.equal(sentText(site('a', { last_ingest_at: null }), now), 'Belum pernah mengirim data');
  const silent = (values) => isSilent(site('a', values), now);
  assert.deepEqual([silent({}), silent({ last_ingest_at: '2026-12-23T05:59:00' }), silent({ last_ingest_at: null }), silent({ last_ingest_at: null, is_active: false })], [false, true, true, false]);
});

test('0, 0 is no place, and a pasted coordinate is checked', () => {
  assert.deepEqual([{ lat: 0, lon: 0 }, { lat: null, lon: null }, { lat: 0, lon: 110 }].map(hasPoint), [false, false, true]);
  assert.deepEqual([pointText({ lat: 0, lon: 0 }), pointText({ lat: -6.17539200001, lon: 106.827 })], ['', '-6.175392, 106.827']);
  assert.match(mapLink({ lat: -0.1, lon: 110.2 }), /query=-0\.1%2C110\.2$/);
  for (const words of ['-6.17539, 106.82700', '(-6.17539, 106.827)', ' -6.17539 106.827 ']) assert.deepEqual(parsePoint(words).point, { lat: -6.17539, lon: 106.827 }, words);
  assert.deepEqual(parsePoint(' '), { point: { lat: null, lon: null }, error: '' });
  assert.match(parsePoint('106.82, -6.1').error, /terbalik/);
  assert.match(parsePoint('48.85, 2.35').error, /luar Indonesia/);
  assert.match(parsePoint('0, 0').error, /luar Indonesia/);
  for (const words of ['-0,10683, 110,293', '110.2', 'Pontianak']) assert.match(parsePoint(words).error, /titik desimal/, words);
});

test('the form sends a whole new site, and only the changes of an existing one', () => {
  const empty = siteForm(null);
  assert.deepEqual(Object.keys(siteErrors(empty, { isNew: true })), ['uid', 'name', 'company_name']);
  const filled = { ...empty, uid: 'NEW-LOG ', name: ' Baru ', company_name: 'PT B' };
  assert.deepEqual(siteErrors(filled, { isNew: true }), {});
  assert.match(siteErrors(filled, { isNew: true, uids: ['NEW-LOG'] }).uid, /sudah dipakai/);
  assert.match(siteErrors({ ...filled, uid: 'A LOG' }, { isNew: true }).uid, /Hanya huruf/);
  assert.deepEqual(sitePayload(filled), { uid: 'NEW-LOG', name: 'Baru', company_name: 'PT B', timezone: 'Asia/Jakarta', is_active: true, lat: null, lon: null });

  const known = site('a', { lat: -0.12345678, lon: 110.2 });
  assert.deepEqual(sitePayload(siteForm(known), known), {});                                   // rounding is no change
  assert.deepEqual(sitePayload({ ...siteForm(known), name: 'X', is_active: false }, known), { name: 'X', is_active: false });
  assert.deepEqual(sitePayload({ ...siteForm(known), point: '' }, known), { lat: null, lon: null });
  const old = site('a', { lat: 0, lon: 0 });
  assert.deepEqual(sitePayload({ ...siteForm(old), name: 'X' }, old), { name: 'X', lat: null, lon: null });
});

test('limits are read as people write them', () => {
  assert.deepEqual(['6,5', '6.5', '1.000', '1.000,5', '350', '', ' '].map(readNumber), [6.5, 6.5, 1000, 1000.5, 350, null, null]);
  assert.ok(['a', '6,5,1', '1.00.0', '-'].every((words) => Number.isNaN(readNumber(words))));
  const rows = limitRows(RULES);
  assert.deepEqual(rows.map((row) => [row.field, row.lower, row.air]), [
    ['ph', true, false], ['tss', false, false], ['cod', false, false], ['nh3n', false, false], ['temp', false, false], ['noise', false, true]]);
  assert.equal(rows[0].values.warning_min, '6,5');
  assert.deepEqual([limitWords(rows[0], 'danger'), limitWords(rows[1], 'danger'), limitWords(rows[2], 'danger')], ['6–9', '200', 'belum diatur']);
  // A rule that is switched off limits nothing.
  assert.equal(limitWords(limitRows([rule('tss', null, 200, null, 150, { is_active: false })])[1], 'danger'), 'belum diatur');
  assert.deepEqual([allDefault(RULES), allDefault([...RULES, rule('cod', null, 350, null, 200, { is_default: false })]), allDefault([])], [true, false, false]);
});

test('limits that make no sense are named, and only changes are written', () => {
  const change = (field, values) => {
    const rows = limitRows(RULES);
    Object.assign(rows.find((row) => row.field === field).values, values);
    return rows;
  };
  const error = (field, values) => limitError(change(field, values).find((row) => row.field === field));
  assert.match(error('ph', { danger_min: '9' }), /Batas bawah/);
  assert.match(error('ph', { danger_max: '90' }), /0 sampai 14/);
  assert.match(error('tss', { danger_max: '100' }), /di dalam baku mutu/);
  assert.match(error('tss', { danger_max: 'x' }), /angka/);
  assert.match(error('tss', { warning_max: '-1' }), /negatif/);
  assert.deepEqual([error('tss', { danger_max: '' }), error('tss', { danger_max: '150' }), error('cod', { danger_max: '350' })], ['', '', '']);

  assert.deepEqual(limitChanges(change('tss', { danger_max: '200,0' })), []);
  assert.deepEqual(limitChanges(change('ph', { danger_min: '5,5' })), [
    { field: 'ph', id: 2, body: { danger_min: 5.5, danger_max: 9, warning_min: 6.5, warning_max: 8.5, is_active: true } }]);
  assert.deepEqual(limitChanges(change('cod', { danger_max: '350' })), [
    { field: 'cod', id: null, body: { danger_min: null, danger_max: 350, warning_min: null, warning_max: null, is_active: true } }]);
});

const SITES = [site('A-LOG'), site('B-LOG', { lat: 0, lon: 0, last_ingest_at: null })];

async function open(user, query = {}) {
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Sites/Index.vue');
  localStorage.setItem('user', JSON.stringify(user));
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push({ path: '/sites', query });
  let state;
  await renderToString(createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } }).use(router));
  await state.loadSites();
  const draw = async () => {
    const html = await renderToString(createSSRApp({ ...page, setup: () => state }).use(router));
    return { html, words: text(html) };
  };
  return { state, router, draw, ...await draw() };
}

test('each account sees its own sites, and only the actions it may use', async () => {
  globalThis.__api = { getSites: async () => SITES };
  const admin = await open({ role: 'admin', sites: [] });
  assert.match(admin.words, /Tambah lokasi .*2 lokasi IPAL A-LOG PT A .*IPAL B-LOG PT A Belum pernah mengirim data .*PETA 2 .*Belum ada koordinat, jadi tidak tampil di peta: IPAL B-LOG \./);
  const viewer = await open({ role: 'viewer', sites: ['A-LOG'] }, { site: 'B-LOG' });
  assert.match(viewer.words, /1 lokasi IPAL A-LOG/);
  assert.doesNotMatch(viewer.words, /IPAL B-LOG|Tambah lokasi/);
  assert.match((await open({ role: 'viewer', sites: [] })).words, /Belum ada lokasi yang bisa dilihat akun ini/);

  const panel = async (role, uid, tab) => (await open({ role, sites: ['A-LOG', 'B-LOG'] }, { site: uid, tab })).words;
  assert.match(await panel('admin', 'A-LOG'), /Ringkasan Baku mutu Kunci logger .*Ubah data lokasi .*sudah punya data tidak bisa dihapus/);
  assert.match(await panel('admin', 'B-LOG'), /Belum diisi, jadi lokasi ini tidak tampil di peta.*Hapus lokasi/);
  const operator = await panel('operator', 'B-LOG', 'kunci');   // not theirs: back to the summary
  assert.match(operator, /Ubah data lokasi/);
  assert.doesNotMatch(operator, /Kunci logger|Hapus lokasi|tidak bisa dihapus/);
  assert.doesNotMatch(await panel('viewer', 'A-LOG'), /Ubah data lokasi|Kunci logger/);
});

test('a site is saved, and what the server refuses is said', async () => {
  const calls = [];
  let refusal = null;
  const write = (name) => async (...args) => { if (refusal) throw { response: { data: { detail: refusal } } }; calls.push([name, ...args]); };
  globalThis.__api = { getSites: async () => SITES, createSite: write('create'), updateSite: write('update'), deleteSite: write('delete') };
  const { state, router } = await open({ role: 'admin', sites: [] }, { site: 'A-LOG' });
  state.editing.value = true;
  refusal = 'boom';
  await state.save({ name: 'X' });
  assert.deepEqual([state.saveError.value, state.editing.value], ['Belum tersimpan. Periksa koneksi, lalu coba lagi.', true]);
  refusal = null;
  await state.save({ name: 'X' });
  assert.deepEqual([calls.splice(0), state.saveError.value, state.editing.value], [[['update', 'A-LOG', { name: 'X' }]], '', false]);
  await state.add();
  assert.deepEqual([state.adding.value, router.currentRoute.value.query], [true, {}]);
  refusal = 'uid exists';
  await state.save({ uid: 'B-LOG' });
  assert.equal(state.saveError.value, 'UID ini sudah dipakai lokasi lain.');
  refusal = null;
  await state.save({ uid: 'B-LOG' });   // opens what was made
  assert.deepEqual([calls.splice(0)[0][0], state.adding.value, router.currentRoute.value.query], ['create', false, { site: 'B-LOG' }]);
});

test('leaving a form with changes asks first', async () => {
  globalThis.__api = { getSites: async () => SITES };
  const { state, router } = await open({ role: 'admin', sites: [] }, { site: 'A-LOG', tab: 'baku-mutu' });
  const { useConfirm } = await vite.ssrLoadModule('/resources/js/Composables/useConfirm.js');
  const { state: question, answer } = useConfirm();
  state.dirty.value = true;
  let leaving = state.select('B-LOG');
  assert.match(question.value.message, /belum disimpan/);
  answer(false);
  await leaving;
  assert.deepEqual([router.currentRoute.value.query, state.dirty.value], [{ site: 'A-LOG', tab: 'baku-mutu' }, true]);
  leaving = state.select('B-LOG');
  answer(true);
  await leaving;
  assert.deepEqual([router.currentRoute.value.query, state.dirty.value], [{ site: 'B-LOG', tab: 'baku-mutu' }, false]);
});

test('limits are a form for those who may change them, and words for the rest', async () => {
  const { default: SiteLimits } = await vite.ssrLoadModule('/resources/js/Components/Sites/SiteLimits.vue');
  const written = [];
  globalThis.__api = {
    getAlertRules: async () => RULES,
    updateAlertRule: async (...args) => written.push(['update', ...args]), createAlertRule: async (...args) => written.push(['create', ...args]),
  };
  const draw = async (canEdit) => {
    let state;
    const props = { site: SITES[0], canEdit };
    await renderToString(createSSRApp({ setup: () => { state = SiteLimits.setup(props, { emit: () => {}, expose: () => {} }); return () => null; } }));
    await state.load();
    return { state, html: await renderToString(createSSRApp({ render: () => h({ ...SiteLimits, setup: () => state }, props) })) };
  };
  const reader = await draw(false);
  assert.match(text(reader.html), /masih bawaan aplikasi.* pH 6–9 6,5–8,5 TSS mg\/L 200 150 COD mg\/L belum diatur belum diatur/);
  assert.doesNotMatch(reader.html, /<input|Simpan/);
  const { state, html } = await draw(true);
  assert.match(html, /aria-label="pH, baku mutu paling rendah"/);
  assert.doesNotMatch(html, /TSS, baku mutu paling rendah/);
  assert.match(text(html), /Tampilkan juga Kebisingan/);
  state.rows.value[1].values.danger_max = '100';
  await state.save();                                    // below the early warning: nothing is sent
  assert.deepEqual(written, []);
  state.rows.value[1].values.warning_max = '80';
  state.rows.value[2].values.danger_max = '350';
  await state.save();
  assert.deepEqual(written.map(([kind, key, body]) => [kind, key, body.field, body.danger_max]), [['update', 3, undefined, 100], ['create', 'A-LOG', 'cod', 350]]);
});
