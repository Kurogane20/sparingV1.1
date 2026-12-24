import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  addMonths, buildSites, deviceErrors, deviceForm, devicePayload, dueWhen, kindsFor, nextOf, readingWords, recordErrors, recordForm,
  recordPayload, schedule, sensorNames, siteDue, targets, thingLabel, usualNext, workText,
} from '../resources/js/Utils/equipment.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The page runs with the real account check and router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => globalThis.__api;`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
};
const standIns = {
  name: 'device-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0device:${name}` : null;
  },
  load: (id) => (id.startsWith('\0device:') ? STAND_INS[id.slice(8)] : null),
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
const routes = ['/devices', '/dashboard', '/loggers'].map((path) => ({ path, component: { render: () => null } }));

// Mid-morning in WIB. A date is stored as noon on the site's clock.
const now = Date.parse('2026-12-24T03:00:00Z');
const at = (date) => `${date}T05:00:00`;
const site = (uid, values = {}) => ({ uid, name: `IPAL ${uid}`, company_name: 'PT A', timezone: 'Asia/Jakarta', is_active: true, ...values });
const device = (id, uid, field, values = {}) => ({
  id, site_uid: uid, field, name: field ? `Sensor ${field}` : 'DEVICE-001', model: field ? 'Merk X' : 'Auto-provisioned', serial_no: field ? `SN${id}` : 'DEVICE-001',
  modbus_addr: 1, is_active: true, sends_data: !field, records: 0, last_done: {}, due: [], ...values,
});
const status = (uid, fields) => ({ site_uid: uid, ph_ok: null, tss_ok: null, debit_ok: null, cod_ok: null, nh3n_ok: null, ...fields });
const calibrated = (from, to) => ({ records: 1, last_done: { calibration: at(from) }, due: to ? [{ type: 'calibration', at: at(to) }] : [] });

const SITES = [site('A'), site('B'), site('C'), site('D', { is_active: false })];
const DEVICES = [
  device(1, 'A', null), device(2, 'A', 'ph', calibrated('2026-09-19', '2026-12-19')), device(3, 'A', 'tss', { is_active: false, due: [{ type: 'cleaning', at: at('2026-01-01') }] }),
  device(4, 'B', null), device(5, 'B', 'cod', calibrated('2026-12-01', '2026-12-31')), device(6, 'B', null, { name: 'Panel surya', serial_no: null, sends_data: false }),
  device(7, 'C', null), device(8, 'D', 'ph', calibrated('2026-01-01', '2026-02-01')),
];
const STATUSES = [status('A', { ph_ok: true, tss_ok: true, cod_ok: false }), status('B', { ph_ok: true })];
const built = () => buildSites(SITES, DEVICES, STATUSES, now);
const one = (uid) => built().find((item) => item.uid === uid);

test('a site shows the sensors its logger reads and those someone registered', () => {
  assert.deepEqual(one('A').sensors.map((sensor) => [sensor.field, sensor.device?.id ?? null]), [['ph', 2], ['tss', null], ['cod', null]]);
  assert.equal(sensorNames(one('A')), 'pH, TSS, COD');            // a failing sensor is installed all the same
  assert.equal(sensorNames(one('B')), 'pH, COD');
  assert.equal(sensorNames(one('C')), 'Sensor belum dicatat');
  assert.deepEqual([one('A').retired.map((item) => item.id), one('B').others.map(thingLabel)], [[3], ['Logger', 'Panel surya']]);
  assert.deepEqual([workText('calibration', DEVICES[1]), workText('inspection', DEVICES[0]), workText('repair', DEVICES[5])], ['Kalibrasi pH', 'Pemeriksaan logger', 'Perbaikan Panel surya']);
});

test('the next date is counted in days on the site’s calendar, the overdue first', () => {
  assert.deepEqual(built().map((item) => item.uid), ['A', 'B', 'C', 'D']);
  assert.deepEqual(['A', 'B', 'C'].map((uid) => siteDue(one(uid))), [
    { text: 'Kalibrasi pH lewat 5 hari', tone: 'late' }, { text: 'Kalibrasi COD 7 hari lagi', tone: 'soon' }, { text: 'Belum ada jadwal', tone: 'none' }]);
  const late = [device(2, 'A', 'ph', calibrated('2026-09-19', '2026-12-19')), device(3, 'A', 'tss', calibrated('2026-09-19', '2026-12-23'))];
  assert.equal(siteDue(buildSites([SITES[0]], late, [], now)[0]).text, '2 perawatan lewat jadwal');
  assert.deepEqual([[-1, ''], [0, ''], [1, ''], [2, ''], [31, '24 Jan 2027']].map(([days, date]) => dueWhen({ days, date })), ['lewat 1 hari', 'hari ini', 'besok', '2 hari lagi', '24 Jan 2027']);
  // What a site no longer watched or a sensor taken out would need is not asked for.
  assert.deepEqual(schedule(built()).map((group) => [group.key, group.items.map((item) => [item.site.uid, item.text])]), [
    ['late', [['A', 'Kalibrasi pH']]], ['month', [['B', 'Kalibrasi COD']]]]);
});

test('a routine keeps its interval, and months end where they end', () => {
  assert.deepEqual([addMonths('2026-12-24', 3), addMonths('2026-01-31', 1), addMonths('2026-11-30', 3), addMonths('2024-02-29', 12)], ['2027-03-24', '2026-02-28', '2027-02-28', '2025-02-28']);
  assert.deepEqual([usualNext(DEVICES[1], 'calibration', 'Asia/Jakarta'), usualNext(DEVICES[1], 'cleaning', 'Asia/Jakarta'), usualNext(DEVICES[4], 'calibration', 'Asia/Jakarta'), usualNext(device(9, 'A', 'ph', calibrated('2026-12-01', '2027-01-20')), 'calibration', 'Asia/Jakarta'), usualNext(null, 'calibration')], ['3', '', '1', '', '']);
  const form = recordForm(one('A'), 'ph', now);
  assert.deepEqual([form.type, form.date, form.next, nextOf(form)], ['calibration', '2026-12-24', '3', '2027-03-24']);
  assert.equal(nextOf({ ...form, type: 'repair' }), '');
});

test('a record says what is missing, and is sent with the day as it is there', () => {
  const place = { ...one('A'), timezone: 'Asia/Makassar' };
  assert.deepEqual(targets(place).map((item) => [item.key, item.id]), [['ph', 2], ['tss', null], ['cod', null], ['1', 1]]);
  assert.equal(recordForm(place, '1', now).type, 'inspection');
  assert.ok(!kindsFor(targets(place)[3]).some((kind) => kind.key === 'calibration'));   // a logger is not calibrated
  const form = { ...recordForm(place, 'ph', now), before: '7,4', after: '7', notes: ' buffer 7,00 ' };
  assert.deepEqual(recordErrors(form, place, now), {});
  assert.deepEqual(recordPayload(form, place.timezone), {
    type: 'calibration', performed_at: '2026-12-24T04:00:00.000Z', next_due_at: '2027-03-24T04:00:00.000Z', notes: 'buffer 7,00', before_value: 7.4, after_value: 7 });
  const errors = (values) => Object.keys(recordErrors({ ...form, ...values }, place, now));
  assert.deepEqual([errors({ target: '' }), errors({ date: '' }), errors({ date: '2026-12-25' }), errors({ before: 'x' }), errors({ type: 'repair', notes: ' ' }), errors({ next: 'date' }), errors({ next: 'date', nextDate: '2026-12-24' })],
    [['target'], ['date'], ['date'], ['reading'], ['notes'], ['next'], ['next']]);
  assert.deepEqual(recordPayload({ ...form, type: 'cleaning', next: '' }, place.timezone).before_value, null);
  assert.deepEqual([
    readingWords({ before_value: 7.4, after_value: 7, offset: -0.4000001, field: 'ph' }), readingWords({ before_value: 90, after_value: 100, offset: 10, field: 'tss' }),
    readingWords({ before_value: 7, after_value: 7, offset: 0, field: 'ph' }), readingWords({ before_value: null, after_value: 7, field: 'ph' }), readingWords({ before_value: null, after_value: null }),
  ], ['Bacaan 7,4 menjadi 7 (−0,4)', 'Bacaan 90 menjadi 100 mg/L (+10)', 'Bacaan 7 menjadi 7', 'Bacaan sesudahnya 7', '']);
});

test('only what changed of a thing is sent', () => {
  const logger = DEVICES[0];
  assert.equal(deviceForm(logger).model, '');   // "Auto-provisioned" is not a model
  assert.deepEqual(devicePayload(deviceForm(logger), logger), {});
  assert.deepEqual(devicePayload({ ...deviceForm(logger), model: 'Raspberry Pi 4' }, logger), { model: 'Raspberry Pi 4' });
  assert.deepEqual(devicePayload({ ...deviceForm(DEVICES[1]), serial_no: ' ', modbus_addr: '9' }, DEVICES[1]), { modbus_addr: 9, serial_no: null });
  assert.deepEqual(devicePayload({ ...deviceForm(null, 'nh3n'), model: ' Merk Y ' }), { field: 'nh3n', name: 'Sensor NH₃-N', modbus_addr: null, model: 'Merk Y', serial_no: null });
  assert.deepEqual(devicePayload({ ...deviceForm(null), name: ' UPS ' }), { name: 'UPS', model: null, serial_no: null });
  const errors = (values, kind) => Object.keys(deviceErrors({ ...deviceForm(null, kind), ...values }));
  assert.deepEqual([errors({}), errors({}, 'ph'), errors({ modbus_addr: '248' }, 'ph'), errors({ modbus_addr: '1.5' }, 'ph'), errors({ modbus_addr: '9' }, 'ph')], [['name'], [], ['modbus_addr'], ['modbus_addr'], []]);
});

const api = (more = {}) => ({ getSites: async () => SITES, getDevices: async () => DEVICES, getLoggerStatus: async () => STATUSES, getSiteMaintenance: async () => [], ...more });
async function open(user, query = {}) {
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Devices/Index.vue');
  localStorage.setItem('user', JSON.stringify(user));
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push({ path: '/devices', query });
  let state;
  await renderToString(createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } }).use(router));
  await state.load();
  const draw = async () => text(await renderToString(createSSRApp({ ...page, setup: () => state }).use(router)));
  return { state, router, draw, words: await draw() };
}

test('each account sees its own sites, and only the actions it may use', async () => {
  globalThis.__api = api();
  const admin = await open({ role: 'admin', sites: [] });
  assert.match(admin.words, /4 lokasi IPAL A pH, TSS, COD .*IPAL C Sensor belum dicatat Belum ada jadwal .*Jadwal perawatan Lewat jadwal Kalibrasi pH IPAL A .*Belum punya jadwal: IPAL C \./);
  const viewer = await open({ role: 'viewer', sites: ['A'] }, { site: 'B' });
  assert.match(viewer.words, /1 lokasi IPAL A/);
  assert.doesNotMatch(viewer.words, /IPAL B/);
  const read = (await open({ role: 'viewer', sites: ['A'] }, { site: 'A' })).words;
  assert.match(read, /pH Merk X, nomor seri SN2, Modbus 1 Kalibrasi terakhir 19 Sep 2026 Kalibrasi pH .*TSS Merk dan nomor seri belum dicatat Belum ada catatan kalibrasi .*Logger ID logger DEVICE-001 .*Sudah tidak dipakai \(1\) TSS , Merk X, nomor seri SN3, Modbus 1/);
  assert.doesNotMatch(read, /Catat perawatan|Isi data|Tambah alat|Pakai lagi/);
  assert.match((await open({ role: 'operator', sites: ['A'] }, { site: 'A' })).words, /Catat perawatan Ubah data .*Isi data .*Tambah alat lain .*Pakai lagi/);
});

test('without any schedule the page says where to start', async () => {
  globalThis.__api = api({ getDevices: async () => [device(1, 'A', null)], getLoggerStatus: async () => { throw new Error('x'); } });
  assert.match((await open({ role: 'admin', sites: [] })).words, /Belum ada perawatan yang dijadwalkan\. Pilih lokasi, lalu catat/);
  assert.doesNotMatch((await open({ role: 'viewer', sites: ['A'] })).words, /Pilih lokasi, lalu catat/);
});

test('the first record of a sensor registers it once, also when the record itself fails', async () => {
  const calls = [];
  let broken = true;
  globalThis.__api = api({
    createDevice: async (body) => { calls.push(['create', body]); return { ok: true, id: 40 }; },
    addMaintenanceLog: async (id, body) => { calls.push(['log', id, body.type]); if (broken) throw new Error('offline'); },
  });
  const { state, router } = await open({ role: 'admin', sites: [] }, { site: 'A' });
  await state.openForm({ kind: 'record', target: 'tss' });
  const record = { target: targets(state.selected.value).find((item) => item.key === 'tss'), body: { type: 'calibration' } };
  await state.saveRecord(record);
  assert.match(state.saveError.value, /Belum tersimpan/);
  assert.ok(state.form.value);
  broken = false;
  await state.saveRecord(record);
  assert.deepEqual(calls, [['create', { site_uid: 'A', field: 'tss', name: 'Sensor TSS' }], ['log', 40, 'calibration'], ['log', 40, 'calibration']]);
  assert.deepEqual([state.form.value, state.saveError.value, router.currentRoute.value.query], [null, '', { site: 'A', tab: 'perawatan' }]);
});

test('a thing is saved, taken out of use and brought back', async () => {
  const calls = [];
  let refusal = null;
  const write = (name) => async (...args) => { if (refusal) throw { response: { status: 409, data: { detail: refusal } } }; calls.push([name, ...args]); return { id: 41 }; };
  globalThis.__api = api({ createDevice: write('create'), updateDevice: write('update'), deleteDevice: write('delete') });
  const { useConfirm } = await vite.ssrLoadModule('/resources/js/Composables/useConfirm.js');
  const { state: question, answer } = useConfirm();
  const { state } = await open({ role: 'admin', sites: [] }, { site: 'A' });
  await state.openForm({ kind: 'device', device: null, field: '' });
  refusal = 'This name or serial number is already in use';
  await state.saveDevice({ name: 'DEVICE-001' });
  assert.match(state.saveError.value, /sudah dipakai alat lain/);
  refusal = null;
  await state.saveDevice({ name: 'UPS' });
  await state.openForm({ kind: 'device', device: DEVICES[1], field: 'ph' });
  await state.saveDevice({});                         // nothing changed: nothing is sent
  assert.deepEqual(calls.splice(0), [['create', { site_uid: 'A', name: 'UPS' }]]);
  await state.openForm({ kind: 'device', device: DEVICES[1], field: 'ph' });
  const retiring = state.retire();
  assert.match(question.value.message, /Tandai pH sudah diganti/);
  answer(true);
  await retiring;
  await state.restore(DEVICES[2]);
  assert.deepEqual(calls, [['update', 2, { is_active: false }], ['update', 3, { is_active: true }]]);
});

test('the records of a site are listed, and removed after a question', async () => {
  const { default: Log } = await vite.ssrLoadModule('/resources/js/Components/Equipment/MaintenanceLog.vue');
  const { useConfirm } = await vite.ssrLoadModule('/resources/js/Composables/useConfirm.js');
  const { state: question, answer } = useConfirm();
  const removed = [];
  const row = (values) => ({ id: 9, device_id: 2, device_name: 'Sensor pH', field: 'ph', type: 'calibration', performed_at: at('2026-12-19'), next_due_at: at('2027-03-19'), notes: 'buffer <7>', performed_by_name: 'Budi', before_value: 7.4, after_value: 7, offset: -0.4, ...values });
  const rows = [row(), row({ id: 8, device_id: 1, device_name: 'DEVICE-001', field: null, type: 'repair', next_due_at: null, notes: 'Ganti adaptor', performed_by_name: null, before_value: null, after_value: null, offset: null })];
  globalThis.__api = { getSiteMaintenance: async () => rows, deleteMaintenanceLog: async (...args) => removed.push(args) };
  const draw = async (canEdit) => {
    let state;
    const props = { site: one('A'), canEdit };
    await renderToString(createSSRApp({ setup: () => { state = Log.setup(props, { emit: () => {}, expose: () => {} }); return () => null; } }));
    await state.load();
    return { state, words: text(await renderToString(createSSRApp({ render: () => h({ ...Log, setup: () => state }, props) }))) };
  };
  assert.match((await draw(false)).words, /Kalibrasi pH 19 Des 2026 Bacaan 7,4 menjadi 7 \(−0,4\) buffer <7> Jadwal berikutnya 19 Mar 2027\. Dicatat oleh Budi .*Perbaikan logger 19 Des 2026 Ganti adaptor/);
  assert.doesNotMatch((await draw(false)).words, /Hapus|Catat perawatan/);
  const { state } = await draw(true);
  const removing = state.remove(rows[0]);
  assert.match(question.value.message, /Hapus catatan Kalibrasi pH tanggal 19 Des 2026\? Jadwal berikutnya ikut terhapus/);
  answer(true);
  await removing;
  assert.deepEqual(removed, [[2, 9]]);
});
