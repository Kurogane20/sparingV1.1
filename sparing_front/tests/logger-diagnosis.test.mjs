import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  compactRange, dayStrip, durationText, eventText, groupEvents, groupRows, historySummary, historyText,
  localTimeText, loggerAlertTitle, missingReadings, panelTabs, recoveryText, rowDomId, sinceDuration,
  statusText, summaryText, uniqueSteps,
} from '../resources/js/Utils/loggerDiagnosis.js';
import { zoneAbbr } from '../resources/js/Utils/helpers.js';

const NOW = Date.parse('2026-11-04T03:00:00Z'); // 10:00 WIB

test('summary counts states in a fixed order and skips zeros', () => {
  const rows = ['normal', 'down', 'normal', 'attention', 'down', 'normal', 'problem', 'down'].map((state) => ({ state }));
  assert.equal(summaryText(rows), '3 normal · 1 perhatian · 1 bermasalah · 3 mati');
  assert.equal(summaryText([]), 'Belum ada logger');
});

test('durations read like the backend', () => {
  assert.equal(durationText(161), '2 jam 41 menit');
  assert.equal(durationText(1500), '1 hari 1 jam');
  assert.equal(durationText(120), '2 jam');
  assert.equal(durationText(0.4), 'kurang dari 1 menit');
});

test('recovery text names the readings lost by an ended down incident only', () => {
  const base = { kind: 'down', ended_at: '2026-10-29T09:43:00Z', data_expected: 81 };
  assert.equal(recoveryText({ ...base, data_recovered: 79 }), '2 bacaan hilang');
  assert.equal(recoveryText({ ...base, data_recovered: 81 }), '');
  assert.equal(recoveryText({ ...base, data_recovered: 0 }), '81 bacaan hilang');
  assert.equal(recoveryText({ ...base, ended_at: null, data_recovered: 0 }), '');
  assert.equal(recoveryText({ ...base, kind: 'rejected', data_recovered: 0 }), '');
});

test('the 30-day strip sums down minutes per local day', () => {
  const cells = dayStrip([
    { kind: 'down', started_at: '2026-10-29T07:02:00Z', ended_at: '2026-10-29T09:43:00Z' }, // 14:02–16:43 WIB
    { kind: 'down', started_at: '2026-11-01T16:00:00Z', ended_at: '2026-11-01T18:00:00Z' }, // 23:00–01:00 WIB
    { kind: 'down', started_at: '2026-11-02T17:00:00', ended_at: null },                    // naive UTC: 3 Nov 00:00 WIB, still open
    { kind: 'rejected', started_at: '2026-10-29T17:00:00Z', ended_at: '2026-10-30T17:00:00Z' },
  ], { timeZone: 'Asia/Jakarta', now: NOW });
  assert.equal(cells.length, 30);
  assert.equal(cells.at(-1).date, '2026-11-04');
  const day = Object.fromEntries(cells.map((cell) => [cell.date, cell]));
  assert.equal(day['2026-10-29'].minutes, 161);
  assert.equal(day['2026-10-29'].level, 'long');
  assert.equal(day['2026-10-29'].text, '29 Okt: gangguan 2 jam 41 menit');
  assert.equal(day['2026-10-30'].level, 'none');
  assert.equal(day['2026-10-30'].text, '30 Okt: tanpa gangguan');
  assert.equal(day['2026-11-01'].minutes, 60);
  assert.equal(day['2026-11-02'].minutes, 60);
  assert.equal(day['2026-11-03'].level, 'full');
  assert.equal(day['2026-11-04'].minutes, 600);
  assert.equal(day['2026-11-04'].level, 'full'); // the whole day so far
});

test('overlapping down incidents count once in the strip', () => {
  const cells = dayStrip([
    { kind: 'down', started_at: '2026-10-29T07:02:00Z', ended_at: '2026-10-29T09:43:00Z' },
    { kind: 'down', started_at: '2026-10-29T08:00:00Z', ended_at: '2026-10-29T10:00:00Z' },
  ], { timeZone: 'Asia/Jakarta', now: NOW });
  const day = cells.find((cell) => cell.date === '2026-10-29');
  assert.equal(day.minutes, 178); // 07:02–10:00 UTC, not 161 + 120
});

test('logger alarm titles cover the new fields and sensors', () => {
  assert.equal(loggerAlertTitle({ field: 'logger_down' }), 'Logger tidak terjangkau');
  assert.equal(loggerAlertTitle({ field: 'rejected_partial' }), 'Sebagian kiriman ditolak server');
  assert.equal(loggerAlertTitle({ field: 'send_fail_klhk' }), 'Kirim ke KLHK gagal');
  assert.equal(loggerAlertTitle({ field: 'sensor_cod' }), 'Sensor COD gagal dibaca');
  assert.equal(loggerAlertTitle({ field: 'something_new' }), 'Kejadian logger');
});

const NOW2 = Date.parse('2026-11-28T03:00:00Z'); // Sab 28 Nov 10:00 WIB / 11:00 WITA

test('durations since a status began read short and stop at months', () => {
  assert.equal(sinceDuration('2026-11-28T02:59:40Z', NOW2), 'baru saja');
  assert.equal(sinceDuration('2026-11-28T02:15:00Z', NOW2), '45 menit');
  assert.equal(sinceDuration('2026-11-27T22:30:00Z', NOW2), '4 jam 30 menit');
  assert.equal(sinceDuration('2026-11-23T19:37:08+00:00', NOW2), '4 hari 7 jam');
  assert.equal(sinceDuration('2026-09-01T02:33:26', NOW2), '88 hari');       // naive = UTC
  assert.equal(sinceDuration('2026-06-12T20:02:47', NOW2), '5 bulan');
  assert.equal(sinceDuration(null, NOW2), '');
});

test('the status line pairs the state with how long it has lasted', () => {
  assert.equal(statusText({ state: 'down', since: '2026-11-23T19:37:08+00:00' }, NOW2), 'Mati · 4 hari 7 jam');
  assert.equal(statusText({ state: 'normal', since: null }, NOW2), 'Normal');
  assert.equal(statusText({ state: 'weird' }, NOW2), 'Tidak diketahui');
});

test('times and ranges are short, on the site clock, with the zone named once', () => {
  const wita = { timeZone: 'Asia/Makassar', now: NOW2 };
  assert.equal(localTimeText('2026-11-23T19:37:08+00:00', wita), '24 Nov 03:37 WITA');
  assert.equal(localTimeText(null, wita), '—');
  assert.equal(compactRange('2026-11-18T16:26:00Z', '2026-11-18T16:52:00Z', wita), '19 Nov 00:26–00:52 WITA');
  assert.equal(compactRange('2026-11-15T06:34:00Z', '2026-11-15T17:02:00Z', wita), '15 Nov 14:34 – 16 Nov 01:02 WITA');
  assert.equal(compactRange('2026-11-23T19:37:08Z', null, wita), '24 Nov 03:37 WITA – sekarang');
  assert.equal(compactRange('2025-12-31T16:30:00Z', '2026-01-01T01:00:00Z', { timeZone: 'Asia/Jakarta', now: NOW2 }),
    '31 Des 2025 23:30 – 1 Jan 08:00 WIB');
});

test('the 30-day summary merges overlapping silences and counts lost readings', () => {
  const incidents = [
    { kind: 'down', started_at: '2026-11-27T00:00:00Z', ended_at: '2026-11-27T02:00:00Z', data_expected: 60, data_recovered: 57 },
    { kind: 'down', started_at: '2026-11-27T01:00:00Z', ended_at: '2026-11-27T03:00:00Z', data_expected: 60, data_recovered: 60 },
    { kind: 'send_fail_klhk', started_at: '2026-11-16T00:00:00Z', ended_at: null },
    { kind: 'down', started_at: '2026-10-01T00:00:00Z', ended_at: '2026-10-30T00:00:00Z' }, // only its last 21 h are inside
    { kind: 'down', started_at: '2026-09-01T00:00:00Z', ended_at: '2026-09-02T00:00:00Z' }, // outside the 30 days
  ];
  const summary = historySummary(incidents, { now: NOW2 });
  assert.deepEqual(summary, { count: 4, downMinutes: 180 + 21 * 60, lostReadings: 3 });
  assert.equal(historyText(summary), '4 gangguan · total 1 hari · 3 bacaan hilang');
  assert.equal(historyText({ count: 2, downMinutes: 0, lostReadings: 0 }), '2 gangguan');
  assert.equal(historyText({ count: 0, downMinutes: 0, lostReadings: 0 }), 'Tidak ada gangguan dalam 30 hari terakhir.');
  assert.equal(missingReadings({ kind: 'down', ended_at: 'x', data_expected: 81, data_recovered: 80 }), 0);
  assert.equal(missingReadings({ kind: 'down', ended_at: 'x', data_expected: 81, data_recovered: 79 }), 2);
});

test('repeated events fold into one line, also when they span two pages', () => {
  const ev = (id, ts, type, detail) => ({ id, ts, type, detail });
  const page1 = [ev(9, '2026-11-24T03:25:00Z', 'send_fail', 'gagal kirim: KLHK'), ev(8, '2026-11-24T02:24:00Z', 'send_fail', 'gagal kirim: KLHK')];
  const page2 = [
    ev(7, '2026-11-24T01:24:00Z', 'send_fail', 'gagal kirim: KLHK'),
    ev(6, '2026-11-21T00:12:00Z', 'started', 'previous_shutdown_clean=True'),
    ev(5, '2026-11-20T23:00:00Z', 'send_fail', 'gagal kirim: KLHK'),
  ];
  const groups = groupEvents([...page1, ...page2]);
  assert.deepEqual(groups.map((g) => [g.type, g.count]), [['send_fail', 3], ['started', 1], ['send_fail', 1]]);
  assert.equal(groups[0].key, 9);
  assert.equal(groups[0].lastTs, '2026-11-24T03:25:00Z');
  assert.equal(groups[0].firstTs, '2026-11-24T01:24:00Z');
});

test('event lines say what happened in words', () => {
  assert.deepEqual(eventText({ type: 'started', detail: 'previous_shutdown_clean=False' }),
    { label: 'Logger menyala', detail: 'shutdown sebelumnya TIDAK bersih', bad: true });
  assert.deepEqual(eventText({ type: 'started', detail: 'previous_shutdown_clean=True' }),
    { label: 'Logger menyala', detail: 'shutdown sebelumnya bersih', bad: false });
  assert.deepEqual(eventText({ type: 'send_fail', detail: 'gagal kirim: KLHK' }),
    { label: 'Gagal kirim data', detail: 'KLHK', bad: false });
  assert.equal(eventText({ type: 'send_fail', detail: 'gagal kirim: MM+KLHK' }).detail, 'MM + KLHK');
  assert.deepEqual(eventText({ type: 'started', detail: 'previous_shutdown_clean=None' }),
    { label: 'Logger menyala', detail: '', bad: false });
  assert.deepEqual(eventText({ type: 'mystery', detail: null }), { label: 'Kejadian', detail: '', bad: false });
});

test('rows group by state in a fixed order; unknown states count as attention', () => {
  const rows = ['normal', 'down', 'unknown', 'attention', 'problem', 'weird', 'down'].map((state, i) => ({ state, site_uid: `S${i}` }));
  assert.deepEqual(groupRows(rows).map((g) => [g.key, g.label, g.rows.map((r) => r.site_uid)]), [
    ['down', 'Mati', ['S1', 'S6']],
    ['problem', 'Bermasalah', ['S4']],
    ['attention', 'Perhatian', ['S2', 'S3', 'S5']],
    ['normal', 'Normal', ['S0']],
  ]);
  assert.deepEqual(groupRows([]), []);
});

test('the panel offers only the tabs a role may see, and each step once', () => {
  assert.deepEqual(panelTabs({}).map((t) => t.key), ['ringkasan', 'riwayat', 'klhk']);
  assert.deepEqual(panelTabs({ device: {} }).map((t) => t.key), ['ringkasan', 'riwayat', 'klhk', 'perangkat']);
  assert.deepEqual(panelTabs({ device: {}, tech: {} }).map((t) => [t.key, t.label]),
    [['ringkasan', 'Ringkasan'], ['riwayat', 'Riwayat'], ['klhk', 'KLHK'], ['perangkat', 'Perangkat'], ['log', 'Log']]);
  assert.deepEqual(uniqueSteps([{ action: 'A' }, { action: 'B' }, { action: 'A' }, {}]), ['A', 'B']);
  assert.deepEqual(uniqueSteps(undefined), []);
  assert.equal(rowDomId('PKN 2/LOG'), 'logger-row-PKN_2_LOG');
});

test('days before the site was registered are not "without disruption"', () => {
  const cells = dayStrip([], { timeZone: 'Asia/Jakarta', now: NOW2, createdAt: '2026-11-26T03:16:00Z' });
  assert.equal(cells.length, 30);
  assert.equal(cells.filter((c) => c.level === 'before').length, 27);
  assert.equal(cells.at(-3).date, '2026-11-26');
  assert.equal(cells.at(-3).level, 'none');
  assert.equal(cells.at(-4).text, '25 Nov: belum terdaftar');
  assert.equal(dayStrip([], { now: NOW2 }).filter((c) => c.level === 'before').length, 0);
});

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

const load = async (name) => (await vite.ssrLoadModule(`/resources/js/Components/Loggers/${name}.vue`)).default;
function render(component, props = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.component('router-link', { setup(_props, { slots }) { return () => h('a', slots.default?.()); } });
  return renderToString(app);
}
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const INCIDENTS = [{
  id: 7, site_uid: 'WMP09-LOG', kind: 'down', started_at: '2026-10-29T07:02:00+00:00',
  ended_at: '2026-10-29T09:43:00+00:00', duration_min: 161, cause: 'internet',
  cause_detail: 'Internet lokasi putus 2 jam 41 menit; data menyusul 98%.', data_expected: 81, data_recovered: 79,
}];

test('DayStrip speaks every day to screen readers', async () => {
  const DayStrip = await load('DayStrip');
  const html = await render(DayStrip, { cells: dayStrip(INCIDENTS, { now: NOW }) });
  assert.equal((html.match(/<li/g) ?? []).length, 30);
  assert.match(text(html), /29 Okt: gangguan 2 jam 41 menit/);
  assert.match(html, /aria-label="Gangguan 30 hari terakhir"/);
});

test('unknown loggers list the uid, path, reason and count', async () => {
  const UnknownLoggers = await load('UnknownLoggers');
  const content = text(await render(UnknownLoggers, { rejections: [
    { uid: 'admin-LOG', site_uid: null, source: 'get-key', reason: 'unknown_uid', count: 12,
      first_at: '2026-11-03T01:00:00+00:00', last_at: '2026-11-04T02:00:00+00:00', last_detail: null },
  ] }));
  assert.match(content, /Logger tak dikenal/);
  assert.match(content, /admin-LOG · get-key · uid belum terdaftar · 12×/);
  const empty = text(await render(UnknownLoggers, { rejections: [] }));
  assert.match(empty, /Tidak ada kiriman dari logger tak dikenal dalam 7 hari terakhir\./);
});

test('the strip names its site for screen readers and does not repeat each day', async () => {
  const DayStrip = await load('DayStrip');
  const html = await render(DayStrip, { cells: dayStrip(INCIDENTS, { now: NOW }), label: 'Gangguan 30 hari terakhir — WMP 09' });
  assert.match(html, /aria-label="Gangguan 30 hari terakhir — WMP 09"/);
  assert.equal((html.match(/29 Okt: gangguan 2 jam 41 menit/g) ?? []).length, 2); // title (aria-hidden) + sr-only
  assert.match(html, /aria-hidden="true"/);
});

test('zones are named the Indonesian way', () => {
  assert.equal(zoneAbbr('Asia/Jakarta'), 'WIB');
  assert.equal(zoneAbbr('Asia/Pontianak'), 'WIB');
  assert.equal(zoneAbbr('Asia/Makassar'), 'WITA');
  assert.equal(zoneAbbr('Asia/Jayapura'), 'WIT');
  assert.equal(zoneAbbr('Asia/Kolkata'), 'UTC+5:30');
  assert.equal(zoneAbbr('Not/AZone'), '');
});
