import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  countKinds, dayLines, headlineText, kindOf, noteText, periodWords, troubleGroups,
} from '../resources/js/Utils/klhk.js';
import { packageRows } from '../resources/js/Utils/klhkExport.js';

// The KLHK tab of the Logger page: what reached KLHK, what did not, and why.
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
const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/\s+/g, ' ');
async function render(props) {
  const component = (await vite.ssrLoadModule('/resources/js/Components/Loggers/PanelKlhk.vue')).default;
  return renderToString(createSSRApp({ render: () => h(component, { now: NOW, timeZone: 'Asia/Jakarta', status: 'ready', ...props }) }));
}

const NOW = Date.parse('2026-12-26T05:00:00Z'); // 12:00 WIB
const OPTS = { now: NOW, timeZone: 'Asia/Jakarta' };
const iso = (value) => new Date(value).toISOString();
function pack(from, { state = 'sent', lateBy = 0, reason = null, minutes = 58, parts, info } = {}) {
  const start = Date.parse(from);
  const end = start + minutes * 60000;
  return {
    from: iso(start), to: iso(end), parts: parts ?? [[iso(start), iso(end)]], readings: 30, state, reason,
    late: lateBy > 15, sent_at: state === 'sent' ? iso(end + lateBy * 60000) : null, ...(info ? { info } : {}),
  };
}

test('a package is on time, late, waiting, or lost', () => {
  assert.equal(kindOf(pack('2026-12-26T00:00:00Z')), 'onTime');
  assert.equal(kindOf(pack('2026-12-26T00:00:00Z', { lateBy: 40 })), 'late');
  assert.equal(kindOf(pack('2026-12-26T00:00:00Z', { state: 'waiting' })), 'waiting');
  for (const state of ['rejected', 'dropped']) assert.equal(kindOf(pack('2026-12-26T00:00:00Z', { state })), 'lost');
});

test('the headline counts what KLHK has, and never claims more days than are known', () => {
  const good = countKinds([pack('2026-12-26T00:00:00Z'), pack('2026-12-26T01:00:00Z', { lateBy: 60 })]);
  assert.equal(headlineText(good, 'dalam 30 hari terakhir'), 'Semua 2 paket dalam 30 hari terakhir sudah diterima KLHK.');
  const mixed = countKinds([pack('2026-12-26T00:00:00Z'), pack('2026-12-26T01:00:00Z', { state: 'waiting' }), pack('2026-12-26T02:00:00Z', { state: 'dropped' })]);
  assert.equal(headlineText(mixed, 'sejak 24 Des'), '1 dari 3 paket sejak 24 Des diterima KLHK, 1 masih menunggu di logger, 1 tidak sampai.');
  assert.equal(periodWords('2026-12-23T18:00:00Z', OPTS), 'sejak 24 Des');       // 01:00 WIB the next day
  assert.equal(periodWords('2026-10-01T00:00:00Z', OPTS), 'dalam 30 hari terakhir');
});

test('days are the site\'s own, a package over midnight is split, and holes stay empty', () => {
  const items = [pack('2026-12-25T16:30:00Z', { lateBy: 60 })];                    // 23:30–00:28 WIB
  const [today, yesterday, before] = dayLines(items, { ...OPTS, since: items[0].from });
  assert.deepEqual([today.label, yesterday.label], ['26 Des', '25 Des']);
  assert.equal(today.segments[0].left, 0);
  assert.ok(Math.abs(yesterday.segments[0].left + yesterday.segments[0].width - 100) < 1e-6);
  assert.equal(today.text, '26 Des: paket 1 menyusul');
  assert.deepEqual([before.before, before.text], [true, '24 Des: belum tercatat']);

  // The logger was off in the night: one package, two stretches, a hole between them.
  const night = pack('2026-12-25T18:00:00Z', {
    minutes: 480, parts: [['2026-12-25T18:00:00Z', '2026-12-25T18:20:00Z'], ['2026-12-26T01:40:00Z', '2026-12-26T02:00:00Z']],
  });
  const [line] = dayLines([night], { ...OPTS, since: '2026-12-01T00:00:00Z' });
  assert.equal(line.segments.length, 2);
  assert.ok(line.segments.every((s) => s.width < 2));
  assert.equal(line.text, '26 Des: paket 1 tepat waktu');                          // still one package
});

test('a known day without packages is empty, not unknown; a lone reading stays visible inside the day', () => {
  const lone = pack('2026-12-26T16:59:59Z', { minutes: 0 });
  const lines = dayLines([lone], { now: Date.parse('2026-12-26T17:00:00Z') - 500, timeZone: 'Asia/Jakarta', since: '2026-12-01T00:00:00Z' });
  assert.equal(lines.length, 30);
  assert.ok(lines[0].segments[0].width >= 0.5 && lines[0].segments[0].left + lines[0].segments[0].width <= 100);
  assert.deepEqual([lines[1].before, lines[1].text], [false, '25 Des: tidak ada kiriman tercatat']);
});

test('an outage is one entry; another reason or a good hour between starts a new one', () => {
  const late = (from, lateBy) => pack(from, { lateBy, reason: 'no_internet' });
  const items = [
    pack('2026-12-26T03:00:00Z', { state: 'waiting', reason: 'timeout' }),
    late('2026-12-26T02:00:00Z', 62), late('2026-12-26T01:00:00Z', 122), late('2026-12-26T00:00:00Z', 182),
    pack('2026-12-25T23:00:00Z'),
    late('2026-12-25T22:00:00Z', 30),
    pack('2026-12-25T21:00:00Z', { state: 'rejected', reason: 'refused', info: 'HTTP 400 | uid' }),
    pack('2026-12-25T20:00:00Z', { state: 'dropped', reason: 'queue_full' }),
  ];
  const groups = troubleGroups(items, OPTS);
  assert.deepEqual(groups.map((g) => [g.title, g.count, g.range]), [
    ['Menunggu di logger', '1 paket', '26 Des 10:00–10:58 WIB'],
    ['Menyusul', '3 paket', '26 Des 07:00–09:58 WIB'],
    ['Menyusul', '1 paket', '26 Des 05:00–05:58 WIB'],
    ['Ditolak KLHK', '1 paket', '26 Des 04:00–04:58 WIB'],
    ['Tidak terkirim', '1 paket', '26 Des 03:00–03:58 WIB'],
  ]);
  assert.equal(groups[0].text, 'Dicoba lagi otomatis oleh logger. Sebab: server KLHK tidak menjawab.');
  assert.equal(groups[1].text, 'Diterima semua pada 26 Des 11:00 WIB. Sebab: internet di lokasi putus.');
  assert.equal(groups[3].text, 'Logger berhenti mencoba; datanya disimpan di logger.');
  assert.equal(groups[3].info, 'HTTP 400 | uid');
  assert.match(groups[4].text, /^Dibuang dari antrean logger sebelum diterima\. Sebab: antrean di logger penuh\.$/);
});

test('an old program, a switched off logger and a quiet one each say so', async () => {
  assert.match(noteText({ enabled: null, items: [] }), /belum mencatat riwayat kiriman KLHK.*diperbarui/);
  assert.match(noteText({ enabled: true, items: [] }), /Belum ada kiriman tercatat/);
  assert.match(noteText({ enabled: false, items: [pack('2026-12-26T00:00:00Z')] }), /sedang dimatikan/);
  assert.equal(noteText({ enabled: true, items: [pack('2026-12-26T00:00:00Z')] }), '');
  const old = await render({ history: { enabled: null, since: null, items: [] } });
  assert.match(text(old), /belum mencatat riwayat/);
  assert.doesNotMatch(old, /<ol|Unduh Excel/);
});

test('the tab shows a week, the counts, the reasons, and the raw answer when it was sent', async () => {
  const items = [
    pack('2026-12-26T03:00:00Z', { state: 'waiting', reason: 'refused', info: 'HTTP 400 | uid' }),
    pack('2026-12-26T02:00:00Z'), pack('2026-12-26T01:00:00Z', { lateBy: 90, reason: 'no_internet' }),
  ];
  const html = await render({ history: { enabled: true, since: items[2].from, items } });
  const content = text(html);
  assert.match(content, /2 dari 3 paket sejak 26 Des diterima KLHK, 1 masih menunggu di logger\./);
  assert.equal((html.match(/<li class="relative/g) ?? []).length, 7);
  assert.match(content, /1 tepat waktu .*1 menyusul .*1 menunggu .*tidak ada kiriman .*belum tercatat/);
  assert.doesNotMatch(content, /0 tidak sampai/);
  assert.match(content, /Jawaban server: HTTP 400 \| uid/);
  assert.doesNotMatch(content, /Tampilkan \d+ hari/);                               // the week shows all there is
  const older = await render({ history: { enabled: true, since: '2026-12-16T05:00:00Z', items } });
  assert.match(text(older), /Tampilkan 11 hari/);
  assert.match(content, /Unduh Excel, 90 hari/);
});

test('loading, a failure, and a failed refresh that keeps what was there', async () => {
  assert.match(text(await render({ status: 'loading' })), /Memuat riwayat kiriman/);
  assert.match(text(await render({ status: 'error' })), /tidak dapat dimuat\. Coba lagi/);
  const history = { enabled: true, since: '2026-12-26T00:00:00Z', items: [pack('2026-12-26T00:00:00Z')] };
  const kept = text(await render({ status: 'error', history }));
  assert.match(kept, /tidak dapat diperbarui\. Coba lagi.*Semua 1 paket/);
  assert.match(text(await render({ history, saving: 'busy' })), /Menyiapkan…/);
  assert.match(text(await render({ history, saving: 'error' })), /Berkas tidak dapat dibuat/);
});

test('the Excel rows run oldest first with real dates on the site\'s clock', () => {
  const rows = packageRows([
    pack('2026-12-26T01:00:00Z', { state: 'waiting', reason: 'timeout' }), pack('2026-12-26T00:00:00Z', { lateBy: 45, reason: 'no_internet' }),
  ], 'Asia/Jakarta');
  assert.equal(rows[0][0], 'Bacaan pertama (WIB)');
  assert.ok(Math.abs(rows[1][0].v - (46382 + 7 / 24)) < 1e-6);                                    // 26 Dec 2026, 07:00
  assert.deepEqual([rows[1][2], rows[1][3], rows[1][5], rows[1][6]], [30, 'menyusul', 45, 'internet di lokasi putus']);
  assert.deepEqual([rows[2][3], rows[2][4], rows[2][5], rows[2][6]], ['menunggu', null, null, 'server KLHK tidak menjawab']);
});
