import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  alarmKind, alarmSentence, alarmStatusText, alarmTitle, groupByLevel, handlingText, limitSentence, listParams,
  parseView, viewQuery,
} from '../resources/js/Utils/alarms.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

test.before(async () => {
  const [{ default: vue }, { createServer }] = await Promise.all([import('@vitejs/plugin-vue'), import('vite')]);
  vite = await createServer({
    appType: 'custom', configFile: false, logLevel: 'silent', plugins: [vue()],
    resolve: { alias: { '@': resolve(projectRoot, 'resources/js') } },
    root: projectRoot, server: { middlewareMode: true },
  });
});
test.after(async () => { await vite?.close(); });

const load = async (name) => (await vite.ssrLoadModule(`/resources/js/Components/${name}.vue`)).default;
function render(component, props = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.component('RouterLink', {
    props: ['to'],
    setup: (props, { slots }) => () => h('a', { href: typeof props.to === 'string' ? props.to : `${props.to.path}?${new URLSearchParams(props.to.query)}` }, slots.default?.()),
  });
  return renderToString(app);
}
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const NOW = Date.parse('2026-12-24T03:00:00Z'); // 10:00 WIB / 11:00 WITA
const alarm = (over = {}) => ({
  id: 7, site_uid: 'A-LOG', site_name: 'IPAL Contoh', site_timezone: 'Asia/Makassar', device_uid: null, field: 'tss',
  value: 214.5, threshold_type: 'danger', status: 'active', category: 'compliance', anomaly_type: null, detail: null,
  triggered_at: '2026-12-24T00:46:00', acknowledged_at: null, followup_note: null, followup_by_name: null,
  followup_at: null, resolved_at: null, ...over,
});
const OFFLINE = alarm({ id: 8, field: 'device_offline', value: 0 });
const LOGGER = alarm({ id: 9, category: 'logger', field: 'logger_down', value: 12, detail: 'Tidak melapor sejak 24 Des 08:30 WITA.' });
const QUALITY = alarm({ id: 10, category: 'data_quality', field: 'ph', anomaly_type: 'implausible', threshold_type: 'warning', value: 14.2, detail: 'ph 14.2 di luar rentang wajar 0–14' });

test('titles say what is true: near, past, offline, logger, doubtful', () => {
  assert.equal(alarmTitle(alarm()), 'TSS melampaui baku mutu');
  assert.equal(alarmTitle(alarm({ threshold_type: 'warning' })), 'TSS mendekati baku mutu'); // not past it
  assert.equal(alarmTitle(alarm({ field: 'ph', value: 5.2 })), 'pH di luar baku mutu');      // may be below
  assert.equal(alarmTitle(OFFLINE), 'Data berhenti masuk');                                   // stored as "compliance"
  assert.equal(alarmTitle(LOGGER), 'Logger tidak terjangkau');
  assert.equal(alarmTitle(QUALITY), 'Nilai pH tidak wajar');
  assert.equal(alarmTitle(alarm({ category: 'data_quality', field: 'ph', anomaly_type: 'flatline' })), 'Nilai pH tidak berubah');
  assert.equal(alarmTitle(alarm({ category: 'data_quality', anomaly_type: null })), 'Kualitas data TSS diragukan');
  assert.deepEqual([alarm(), OFFLINE, LOGGER, QUALITY].map(alarmKind), ['compliance', 'device', 'device', 'data_quality']);
});

test('the sentence carries the reading or the server note, in Indonesian numbers', () => {
  assert.equal(alarmSentence(alarm()), 'Terukur 214,5 mg/L.');
  assert.equal(alarmSentence(alarm({ field: 'ph', value: 5.2 })), 'Terukur 5,2.');
  assert.equal(alarmSentence(QUALITY), 'pH 14,2 di luar rentang wajar 0–14.');
  assert.equal(alarmSentence(LOGGER), 'Tidak melapor sejak 24 Des 08:30 WITA.');
  assert.doesNotMatch(alarmSentence(OFFLINE), /Terukur|\d/);   // its value 0 is not a reading
  assert.equal(alarmSentence(alarm({ value: null })), '');
});

test('limits come from the current rule and say so', () => {
  const tss = { field: 'tss', warning_min: null, warning_max: 150, danger_min: null, danger_max: 200 };
  assert.equal(limitSentence(alarm(), tss), 'Baku mutu saat ini maks. 200 mg/L.');
  assert.equal(limitSentence(alarm({ threshold_type: 'warning' }), tss), 'Batas waspada saat ini maks. 150 mg/L, baku mutu maks. 200 mg/L.');
  assert.equal(limitSentence(alarm({ field: 'ph' }), { danger_min: 6, danger_max: 9 }), 'Baku mutu saat ini 6–9.');
  assert.equal(limitSentence(alarm(), null), '');
  assert.equal(limitSentence(OFFLINE, tss), '');
});

test('status and handling name the time on the site clock and the person', () => {
  assert.equal(alarmStatusText(alarm(), NOW), 'Bahaya · 2 jam 14 menit');
  assert.equal(handlingText(alarm(), NOW), 'Belum ditindaklanjuti');
  const taken = alarm({ status: 'acknowledged', followup_by_name: 'Budi', threshold_type: 'warning' });
  assert.equal(alarmStatusText(taken, NOW), 'Waspada · 2 jam 14 menit');
  assert.equal(handlingText(taken, NOW), 'Ditindaklanjuti Budi');
  const ended = alarm({ status: 'resolved', resolved_at: '2026-12-24T01:26:00' });
  assert.equal(alarmStatusText(ended, NOW), 'Selesai · berlangsung 40 menit');
  assert.equal(handlingText(ended, NOW), 'Selesai 24 Des 09:26 WITA');
  assert.equal(alarmStatusText({ ...ended, resolved_at: ended.triggered_at }, NOW), 'Selesai · berlangsung kurang dari 1 menit');
});

test('"Semua" asks the API for every status; the URL keeps only what differs from the default', () => {
  assert.equal(listParams(parseView({ status: 'all' }), 20).status, 'all'); // omitted, the API means "active"
  assert.deepEqual(listParams(parseView({}), 20), { page: 1, per_page: 20, status: 'active', sort: 'severity' });
  assert.deepEqual(
    listParams(parseView({ status: 'resolved', site: 'A-LOG', kind: 'device', level: 'danger', page: '3' }), 20),
    { page: 3, per_page: 20, status: 'resolved', sort: 'newest', site_uid: 'A-LOG', kind: 'device', threshold_type: 'danger' },
  );
  assert.deepEqual(viewQuery(parseView({})), {});
  const query = { status: 'all', site: 'A-LOG', kind: 'device', level: 'danger', page: '3', alarm: '7' };
  assert.deepEqual(viewQuery(parseView(query)), query);
  assert.deepEqual(parseView({ status: 'x', kind: ['device'], level: 'y', page: '-1', alarm: '7abc' }), parseView({}));
});

test('the filters show a count per status and mark the chosen one', async () => {
  const AlarmFilters = await load('Alarms/AlarmFilters');
  const props = { view: parseView({ site: 'A-LOG' }), counts: { active: 3, acknowledged: 0, resolved: 1240 }, sites: [{ uid: 'A-LOG', name: 'IPAL Contoh' }] };
  const html = await render(AlarmFilters, props);
  assert.match(text(html), /3 Belum ditindaklanjuti 0 Dalam tindak lanjut 1\.240 Selesai 1\.243 Semua/);
  assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
  assert.match(text(html), /Hapus filter/);
  const plain = text(await render(AlarmFilters, { view: parseView({}), counts: null }));
  assert.match(plain, /– Belum ditindaklanjuti – Dalam tindak lanjut – Selesai – Semua/); // not known yet, so not zero
  assert.doesNotMatch(plain, /Hapus filter/);
});

test('open alarms are grouped danger first; ended ones keep their order', async () => {
  const AlarmList = await load('Alarms/AlarmList');
  assert.deepEqual(groupByLevel([QUALITY, alarm(), LOGGER]).map((g) => [g.key, g.rows.map((r) => r.id)]), [['danger', [7, 9]], ['warning', [10]]]);
  const html = await render(AlarmList, { rows: [QUALITY, alarm()], tab: 'active', selected: 7, now: NOW });
  assert.match(text(html), /Bahaya TSS melampaui baku mutu Bahaya · 2 jam 14 menit IPAL Contoh Terukur 214,5 mg\/L\. Mulai 24 Des 08:46 WITA Waspada Nilai pH tidak wajar/);
  assert.match(html, /<button id="alarm-row-7"[^>]*aria-current="true"/);
  assert.match(html, /aria-label="TSS melampaui baku mutu, IPAL Contoh\. Bahaya · 2 jam 14 menit\. Belum ditindaklanjuti"/);
  const flat = await render(AlarmList, { rows: [QUALITY, alarm()], now: NOW });
  assert.doesNotMatch(flat, /<h4/);
  assert.match(text(flat), /WITA · Belum ditindaklanjuti/);   // among all statuses it has to be said
  assert.ok(flat.indexOf('alarm-row-10') < flat.indexOf('alarm-row-7'));
});

const button = (html, label) => new RegExp(`<button[^>]*>${label}</button>`).exec(html)?.[0];

test('an operator can close an alarm only with a note; a viewer only reads', async () => {
  const AlarmPanel = await load('Alarms/AlarmPanel');
  const empty = await render(AlarmPanel, { alarm: alarm(), canOperate: true, draft: '  ', now: NOW });
  assert.match(button(empty, 'Selesaikan alarm'), / disabled(?=[ >])/);
  assert.doesNotMatch(button(empty, 'Mulai tindak lanjut'), / disabled(?=[ >])/);  // the note is optional here
  const noted = await render(AlarmPanel, { alarm: alarm(), canOperate: true, draft: 'Bak dikuras', now: NOW });
  assert.doesNotMatch(button(noted, 'Selesaikan alarm'), / disabled(?=[ >])/);
  const taken = alarm({ status: 'acknowledged', followup_by_name: 'Budi', followup_at: '2026-12-24T01:00:00', acknowledged_at: '2026-12-24T01:00:00', followup_note: 'Cek bak' });
  const working = await render(AlarmPanel, { alarm: taken, canOperate: true, draft: 'Cek bak', now: NOW });
  assert.match(text(working), /Ditindaklanjuti 24 Des 09:00 WITA Oleh Budi/);
  assert.match(working, /Simpan catatan/);
  const viewer = await render(AlarmPanel, { alarm: taken, canOperate: false, draft: 'Cek bak', now: NOW });
  assert.doesNotMatch(viewer, /<textarea|Selesaikan alarm|Simpan catatan/);
  assert.match(text(viewer), /Cek bak/);
  assert.match(text(await render(AlarmPanel, { alarm: alarm(), now: NOW })), /Belum ada yang menindaklanjuti\./);
});

test('an alarm that ended on its own does not claim a follow-up', async () => {
  const AlarmPanel = await load('Alarms/AlarmPanel');
  const ended = { ...OFFLINE, status: 'resolved', resolved_at: '2026-12-24T01:26:00', followup_at: '2026-12-24T01:26:00', followup_note: 'Otomatis: data kembali diterima' };
  const html = await render(AlarmPanel, { alarm: ended, canOperate: true, draft: ended.followup_note, now: NOW });
  assert.doesNotMatch(text(html), /Ditindaklanjuti|Oleh/);
  assert.doesNotMatch(html, /<textarea/);
  assert.match(text(html), /Selesai · berlangsung 40 menit .* Tingkat Bahaya .* Selesai 24 Des 09:26 WITA/);
  assert.match(text(html), /Otomatis: data kembali diterima/);
  assert.match(html, /href="\/loggers\?logger=A-LOG"/);   // offline and logger alarms lead to the diagnosis
  assert.doesNotMatch(await render(AlarmPanel, { alarm: alarm(), now: NOW }), /\/loggers/);
});

test('the dashboard form names the alarm in words, not "tss = 214.5"', async () => {
  const Modal = await load('AlertFollowupModal');
  const content = text(await render(Modal, { open: true, alert: alarm() }));
  assert.match(content, /TSS melampaui baku mutu\. Terukur 214,5 mg\/L\./);
  assert.doesNotMatch(content, /tss =/);
});
