import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { dayStrip } from '../resources/js/Utils/loggerDiagnosis.js';

// Components of the Logger page (logger page redesign spec), rendered with Vite SSR.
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
  return renderToString(app);
}
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const NOW2 = Date.parse('2026-11-28T03:00:00Z'); // 10:00 WIB / 11:00 WITA

test('the strip blanks days before registration, grows in the panel, and keeps sr-only text inside', async () => {
  const DayStrip = await load('DayStrip');
  const cells = dayStrip([], { now: NOW2, createdAt: '2026-11-26T03:16:00Z' });
  const html = await render(DayStrip, { cells, large: true, label: 'Gangguan 30 hari terakhir — X' });
  assert.match(html, /border-dashed/);
  assert.match(html, /<ol class="[^"]*h-5/);
  assert.match(text(html), /25 Nov: belum terdaftar/);
  assert.equal((html.match(/<li class="[^"]*\brelative\b/g) ?? []).length, 30);
  const small = await render(DayStrip, { cells });
  assert.match(small, /<ol class="[^"]*h-3/);
});

test('one legend names the four strip colours', async () => {
  const StripLegend = await load('StripLegend');
  // SSR escapes < and >; the test's text() helper leaves the entities as they are.
  assert.match(text(await render(StripLegend)), /30 hari: tanpa gangguan &lt; 1 jam &gt; 1 jam seharian/);
  assert.doesNotMatch(text(await render(StripLegend)), /belum terdaftar/);
  assert.match(text(await render(StripLegend, { before: true })), /seharian belum terdaftar/);
});

test('the layout keeps absolutely positioned text inside the scroll area', () => {
  const layout = readFileSync(resolve(projectRoot, 'resources/js/Layouts/AppLayout.vue'), 'utf8');
  assert.match(layout, /<main class="relative /);
});

const LIST_ROWS = [
  { site_uid: 'PKN-LOG', site_name: 'WMP04', timezone: 'Asia/Makassar', state: 'down', since: '2026-11-23T19:37:08+00:00',
    headline: 'Tidak melapor sejak 24 Nov 03:37 WITA.', site_created_at: '2026-06-01T00:00:00+00:00', findings: [] },
  { site_uid: 'PKN2-LOG', site_name: 'WMP10', timezone: 'Asia/Makassar', state: 'attention', since: '2026-11-26T03:24:00+00:00',
    headline: 'Sensor pH gagal dibaca sejak 26 Nov 11:24 WITA.', findings: [] },
  { site_uid: 'FSK-LOG', site_name: 'FSK LOG', timezone: 'Asia/Jakarta', state: 'normal', since: null,
    headline: 'Melapor 1 menit lalu, kirim ke MM & KLHK berhasil.', findings: [] },
];

test('the list groups loggers, says how long, never repeats the steps, and marks the open one', async () => {
  const LoggerList = await load('LoggerList');
  const html = await render(LoggerList, { rows: LIST_ROWS, incidentsBySite: {}, selected: 'PKN-LOG', now: NOW2 });
  const content = text(html);
  assert.match(content, /Mati \(1\).*Perhatian \(1\).*Normal \(1\)/);
  assert.match(content, /WMP04 Mati · 4 hari 7 jam Tidak melapor sejak 24 Nov 03:37 WITA\./);
  assert.match(content, /WMP10 Perhatian · 1 hari 23 jam Sensor pH gagal/);
  assert.match(content, /FSK LOG Normal Melapor 1 menit lalu/);
  assert.doesNotMatch(content, /Langkah|Normal ·/);
  assert.match(html, /<button id="logger-row-PKN-LOG"[^>]*aria-current="true"/);
  assert.doesNotMatch(html, /<button id="logger-row-FSK-LOG"[^>]*aria-current/);
  assert.match(html, /aria-label="WMP04, Mati · 4 hari 7 jam\. Tidak melapor sejak 24 Nov 03:37 WITA\."/);
  assert.match(html, /fa-chevron-right/);
  const compact = await render(LoggerList, { rows: LIST_ROWS, selected: 'PKN-LOG', compact: true, now: NOW2 });
  assert.doesNotMatch(compact, /fa-chevron-right|hari ini/);
});

test('when the history cannot be loaded the strips turn grey instead of claiming no disruption', async () => {
  const LoggerList = await load('LoggerList');
  const html = await render(LoggerList, { rows: LIST_ROWS.slice(0, 1), historyFailed: true, now: NOW2 });
  assert.match(html, /bg-\[#E3E8E9\]/);
  assert.match(text(html), /riwayat tidak dapat dimuat/);
  assert.match(text(html), /Riwayat 30 hari tidak dapat dimuat\./);
  assert.doesNotMatch(text(html), /tanpa gangguan/);
});

const DEVICE = {
  last_heartbeat_at: '2026-11-23T19:37:08+00:00', internet_ok: true, last_send_ok_mm: true, last_send_ok_klhk: false,
  buffer_depth: 6, daily_sent: 450, op_status: 0, sensors: { ph: true, tss: true, debit: true, cod: null, nh3n: null },
};
const TECH = { uid: 'PKN-LOG', logger_version: null, uptime_s: 2876661, cpu_pct: 2, mem_pct: 18, disk_pct: 8, cpu_temp: 28, rejections: [] };
const STEP_SITE = 'Cek di lokasi: logger menyala, lampu modem/internet, lalu restart logger.';
const FINDINGS = [
  { code: 'down', kind: 'down', severity: 'danger', since: '2026-11-23T19:37:08+00:00',
    title: 'Tidak melapor sejak 24 Nov 03:37 WITA.', action: STEP_SITE, tech: 'heartbeat terakhir 2026-11-23T19:37:08+00:00' },
  { code: 'send_fail_klhk', kind: 'send_fail_klhk', severity: 'warning', since: '2026-11-15T22:55:17+00:00',
    title: 'Kiriman ke KLHK gagal sejak 16 Nov 06:55 WITA.', action: 'Tim MM: periksa uid KLHK (uid_2) di konfigurasi logger.', tech: 'last_send_ok_klhk=false' },
  { code: 'unstable_power', kind: 'unstable_power', severity: 'warning', since: '2026-11-23T10:00:00+00:00',
    title: 'Logger 3× mati mendadak dalam 24 jam.', action: STEP_SITE },  // same step as the first: shown once
];
const ADMIN_DOWN = {
  site_uid: 'PKN-LOG', site_name: 'WMP04', timezone: 'Asia/Makassar', state: 'down', headline: FINDINGS[0].title,
  since: FINDINGS[0].since, last_heartbeat_at: '2026-11-23T19:37:08+00:00', last_data_at: '2026-11-23T19:24:53+00:00',
  site_created_at: '2026-06-01T00:00:00+00:00', findings: FINDINGS, device: DEVICE, tech: TECH,
};
const VIEWER_DOWN = { ...ADMIN_DOWN, findings: FINDINGS.map(({ action, tech, ...f }) => f), device: undefined, tech: undefined };
const HISTORY = [
  { id: 15, kind: 'down', started_at: '2026-11-23T19:37:08+00:00', ended_at: null, duration_min: null, cause_detail: null },
  { id: 14, kind: 'down', started_at: '2026-11-18T16:26:00+00:00', ended_at: '2026-11-18T16:52:00+00:00', duration_min: 26,
    cause_detail: 'Internet lokasi putus 26 menit; data menyusul 93%.', data_expected: 14, data_recovered: 13 },
  { id: 13, kind: 'send_fail_klhk', started_at: '2026-11-15T22:55:00+00:00', ended_at: null, duration_min: null, cause_detail: null },
  { id: 12, kind: 'down', started_at: '2026-11-15T06:34:00+00:00', ended_at: '2026-11-15T07:38:00+00:00', duration_min: 64,
    cause_detail: 'Internet lokasi putus 1 jam 4 menit; data menyusul 97%.', data_expected: 33, data_recovered: 30 },
  { id: 11, kind: 'down', started_at: '2026-11-13T00:01:00+00:00', ended_at: '2026-11-13T00:29:00+00:00', duration_min: 28,
    cause_detail: 'Internet lokasi putus 28 menit; data menyusul 93%.' },
];

test('Ringkasan says what is wrong, each step once, and the key facts; a viewer gets no steps', async () => {
  const PanelSummary = await load('PanelSummary');
  const content = text(await render(PanelSummary, { row: ADMIN_DOWN, incidents: HISTORY, now: NOW2 }));
  assert.match(content, /Logger tidak terjangkau Tidak melapor sejak 24 Nov 03:37 WITA\./);
  assert.match(content, /Kiriman ke KLHK gagal sejak 16 Nov 06:55 WITA\./);
  assert.equal((content.match(/Cek di lokasi/g) ?? []).length, 1);
  assert.match(content, /Tim MM: periksa uid KLHK/);
  assert.match(content, /Heartbeat terakhir 24 Nov 03:37 WITA/);
  assert.match(content, /Data terakhir masuk 24 Nov 03:24 WITA/);
  assert.match(content, /Gangguan 30 hari 5× · total 4 hari 9 jam/);
  const viewer = text(await render(PanelSummary, { row: VIEWER_DOWN, incidents: HISTORY, now: NOW2 }));
  assert.doesNotMatch(viewer, /Langkah|Cek di lokasi/);
  const normal = text(await render(PanelSummary, { row: { ...VIEWER_DOWN, state: 'normal', findings: [], headline: 'Melapor baru saja.' }, now: NOW2 }));
  assert.match(normal, /Melapor baru saja\./);
});

test('Riwayat summarises 30 days, lists four disruptions in short ranges, and offers the rest', async () => {
  const PanelHistory = await load('PanelHistory');
  const html = await render(PanelHistory, { incidents: HISTORY, timeZone: 'Asia/Makassar', siteName: 'WMP04', now: NOW2 });
  const content = text(html);
  assert.match(content, /5 gangguan · total 4 hari 9 jam · 3 bacaan hilang/);
  assert.match(content, /Logger tidak terjangkau 24 Nov 03:37 WITA – sekarang Masih berlangsung\./);
  assert.match(content, /19 Nov 00:26–00:52 WITA · 26 menit Internet lokasi putus 26 menit; data menyusul 93%\./);
  assert.match(content, /Kirim ke KLHK gagal 16 Nov 06:55 WITA – sekarang/);
  assert.match(html, /data menyusul 97%\. 3 bacaan hilang/);           // raw HTML: the space really is there
  assert.doesNotMatch(content, /13 Nov 08:01/);                        // the fifth one waits behind the button
  assert.match(content, /Tampilkan semua \(5\)/);
  assert.match(html, /aria-label="Gangguan 30 hari terakhir — WMP04"/);
  const failed = text(await render(PanelHistory, { incidents: [], failed: true, now: NOW2 }));
  assert.match(failed, /Riwayat tidak dapat dimuat\. Coba lagi/);
});

test('Perangkat reads the last heartbeat: sends, sensors (absent ones named so), tech only for admins', async () => {
  const PanelDevice = await load('PanelDevice');
  const content = text(await render(PanelDevice, { device: DEVICE, tech: TECH, findings: FINDINGS, timeZone: 'Asia/Makassar', now: NOW2 }));
  assert.match(content, /Keadaan saat heartbeat terakhir \(24 Nov 03:37 WITA\)/);
  assert.match(content, /Internet tersambung Kirim ke MM berhasil Kirim ke KLHK gagal Antrean belum terkirim 6 Terkirim hari ini 450 Status operasional Normal/);
  assert.match(content, /pH ✓ TSS ✓ Debit ✓ COD tidak terpasang NH₃-N tidak terpasang/);
  assert.match(content, /Teknis uid PKN-LOG/);
  assert.match(content, /last_send_ok_klhk=false/);
  const operator = text(await render(PanelDevice, { device: DEVICE, tech: null, findings: [], timeZone: 'Asia/Makassar', now: NOW2 }));
  assert.doesNotMatch(operator, /Teknis|PKN-LOG/);
});

test('Log folds 50 hourly KLHK failures into one line and flags an unclean start', async () => {
  const PanelLog = await load('PanelLog');
  const hourly = Array.from({ length: 50 }, (_, i) => ({
    id: 100 - i, type: 'send_fail', detail: 'gagal kirim: KLHK',
    ts: new Date(Date.parse('2026-11-23T19:25:00Z') - i * 3600000).toISOString(),
  }));
  const events = [...hourly, { id: 40, ts: '2026-11-21T00:12:00Z', type: 'started', detail: 'previous_shutdown_clean=False' }];
  const html = await render(PanelLog, { events, status: 'ready', hasMore: true, timeZone: 'Asia/Makassar', now: NOW2 });
  const content = text(html);
  assert.equal((html.match(/<li /g) ?? []).length, 2);
  assert.match(content, /24 Nov 03:25 WITA Gagal kirim data — KLHK ×50 berulang sejak 22 Nov 02:25 WITA/);
  assert.match(content, /21 Nov 08:12 WITA Logger menyala — shutdown sebelumnya TIDAK bersih/);
  assert.match(content, /Muat lebih lama/);
  assert.match(text(await render(PanelLog, { events: [], status: 'error' })), /Log tidak dapat dimuat\. Coba lagi/);
  assert.match(text(await render(PanelLog, { events: [], status: 'loading' })), /Memuat kejadian…/);
  assert.match(text(await render(PanelLog, { events: [], status: 'ready' })), /Belum ada kejadian tercatat\./);
});

const tabLabels = (html) => [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((m) => m[1].trim());

test('the panel shows only the tabs a role may see, one at a time', async () => {
  const LoggerPanel = await load('LoggerPanel');
  const viewer = await render(LoggerPanel, { row: VIEWER_DOWN, tab: 'log', incidents: HISTORY, now: NOW2 });
  assert.deepEqual(tabLabels(viewer), ['Ringkasan', 'Riwayat', 'KLHK']);
  assert.match(viewer, /aria-selected="true"[^>]*>Ringkasan</);         // "log" is not this role's: Ringkasan
  assert.doesNotMatch(text(viewer), /Langkah/);

  const admin = await render(LoggerPanel, { row: ADMIN_DOWN, tab: 'riwayat', incidents: HISTORY, now: NOW2 });
  assert.deepEqual(tabLabels(admin), ['Ringkasan', 'Riwayat', 'KLHK', 'Perangkat', 'Log']);
  const content = text(admin);
  assert.match(content, /WMP04 Mati · 4 hari 7 jam/);
  assert.match(content, /Tampilkan semua \(5\)/);
  assert.doesNotMatch(content, /Langkah|Koneksi/);                       // one tab at a time
  assert.match(admin, /aria-label="Tutup rincian WMP04"/);
  assert.match(admin, /role="tabpanel"[^>]*aria-labelledby="logger-tab-riwayat"/);
});

test('list and panel survive odd data: spaced uid, no findings, an open incident without a duration', async () => {
  const LoggerList = await load('LoggerList');
  const LoggerPanel = await load('LoggerPanel');
  const row = { ...VIEWER_DOWN, site_uid: 'PKN 2/LOG', findings: undefined, since: null, site_created_at: undefined };
  assert.match(await render(LoggerList, { rows: [row], now: NOW2 }), /id="logger-row-PKN_2_LOG"/);
  const summary = text(await render(LoggerPanel, { row, incidents: [], now: NOW2 }));
  assert.match(summary, /Tidak melapor sejak 24 Nov 03:37 WITA\./);     // no findings: the headline
  const history = text(await render(LoggerPanel, { row, tab: 'riwayat', incidents: [HISTORY[0]], now: NOW2 }));
  assert.match(history, /24 Nov 03:37 WITA – sekarang Masih berlangsung\./);
  assert.doesNotMatch(summary + history, /undefined|NaN/);
});
