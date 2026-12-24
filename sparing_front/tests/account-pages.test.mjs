import assert from 'node:assert/strict';
import test from 'node:test';
import { createSSRApp } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  accessBySite, accessText, accountErrors, accountForm, accountPayload, buildAccounts, groupAccounts, makePassword, passwordError, signInText,
} from '../resources/js/Utils/accounts.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
let vite;

// The pages run with the real session code and router; only the server and the frame are stand-ins.
const STAND_INS = {
  useApi: `export const useApi = () => globalThis.__api;`,
  AppLayout: `export default { render() { return this.$slots.default(); } };`,
};
const standIns = {
  name: 'account-stand-ins', enforce: 'pre',
  resolveId: (id) => {
    const name = id.split('/').at(-1).replace(/\.(vue|js)$/, '');
    return name in STAND_INS ? `\0account:${name}` : null;
  },
  load: (id) => (id.startsWith('\0account:') ? STAND_INS[id.slice(9)] : null),
};

const kept = {};
test.before(async () => {
  globalThis.localStorage = { getItem: (name) => kept[name] ?? null, setItem: (name, value) => { kept[name] = String(value); }, removeItem: (name) => { delete kept[name]; } };
  const [{ default: vue }, { createServer }] = await Promise.all([import('@vitejs/plugin-vue'), import('vite')]);
  vite = await createServer({
    appType: 'custom', configFile: false, logLevel: 'silent', plugins: [standIns, vue()],
    resolve: { alias: { '@': resolve(projectRoot, 'resources/js') } },
    root: projectRoot, server: { middlewareMode: true },
  });
});
test.after(async () => { await vite?.close(); });

const text = (html) => html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const routes = ['/users', '/settings', '/sites', '/devices', '/alarms'].map((path) => ({ path, component: { render: () => null } }));

const site = (uid, values = {}) => ({ uid, name: `IPAL ${uid}`, company_name: 'PT A', timezone: 'Asia/Jakarta', is_active: true, last_ingest_at: null, ...values });
const user = (id, name, role, site_uids = [], values = {}) => ({ id, name, email: `${name.toLowerCase()}@example.com`, role, is_active: true, created_at: '2026-06-03T16:37:02', site_uids, ...values });
const SITES = [site('A'), site('B'), site('C'), site('D')];
const USERS = [
  user(1, 'Rina', 'admin'), user(2, 'Budi', 'viewer', ['B', 'A']), user(3, 'Sari', 'viewer', ['C', 'B', 'A']),
  user(4, 'Tono', 'operator'), user(5, 'Lama', 'viewer', ['A'], { is_active: false }),
];
const built = () => buildAccounts(USERS, SITES);

test('the list is in parts, and an account without a site stands out', () => {
  assert.deepEqual(groupAccounts(built()).map((group) => [group.label, group.items.map((item) => `${item.name}: ${accessText(item).text}`)]), [
    ['Admin', ['Rina: Semua lokasi']], ['Operator', ['Tono: Belum diberi lokasi']], ['Viewer', ['Budi: IPAL A, IPAL B', 'Sari: 3 lokasi']], ['Tidak aktif', ['Lama: IPAL A']]]);
  const tone = (values) => accessText({ role: 'viewer', is_active: true, sites: [], ...values }).tone;
  assert.deepEqual([tone({}), tone({ is_active: false }), tone({ role: 'admin' })], ['late', 'plain', 'plain']);
  const found = (words) => groupAccounts(built(), words).flatMap((group) => group.items.map((item) => item.name));
  assert.deepEqual([found(' IPAL c '), found('BUDI@'), found('xyz')], [['Sari'], ['Budi'], []]);
});

test('per site the accounts that can open it, without admins and closed accounts', () => {
  assert.deepEqual(accessBySite(SITES, built()).map((row) => [row.name, row.accounts.map((item) => item.name)]), [
    ['IPAL A', ['Budi', 'Sari']], ['IPAL B', ['Budi', 'Sari']], ['IPAL C', ['Sari']], ['IPAL D', []]]);
});

test('a password follows the rule of the server, and a made-up one always does', () => {
  assert.deepEqual(['Rahasia1', 'Pendek1', 'tanpakapital1', 'TanpaAngka', 'A1'.repeat(65)].map((word) => Boolean(passwordError(word))), [false, true, true, true, true]);
  const made = Array.from({ length: 300 }, makePassword);
  assert.equal(new Set(made).size, 300);
  for (const word of made) {
    assert.match(word, /^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
    assert.doesNotMatch(word, /[lIoO01i]/);
    assert.equal(passwordError(word), '');
  }
});

test('a new account is sent whole, a changed one only where it changed', () => {
  const fresh = { ...accountForm(null), name: ' Dewi ', email: ' dewi@example.com ', password: 'Rahasia1', site_uids: ['B', 'A'] };
  assert.deepEqual(accountPayload(fresh), { name: 'Dewi', email: 'dewi@example.com', role: 'viewer', site_uids: ['A', 'B'], password: 'Rahasia1' });
  assert.deepEqual(accountPayload({ ...fresh, role: 'admin' }).site_uids, []);
  const [, budi] = USERS;
  assert.deepEqual(accountPayload(accountForm(budi), budi), {});     // the order of the sites is no change
  assert.deepEqual(accountPayload({ ...accountForm(budi), site_uids: ['A'] }, budi), { site_uids: ['A'] });
  assert.deepEqual(accountPayload({ ...accountForm(budi), role: 'admin' }, budi), { role: 'admin', site_uids: [] });
  const wrong = (values, isNew) => Object.keys(accountErrors({ ...fresh, ...values }, { isNew }));
  assert.deepEqual([wrong({}, true), wrong({ name: ' ', email: 'dewi@', password: 'x' }, true), wrong({ password: '' }, false)], [[], ['name', 'email', 'password'], []]);
});

/** Opens a page as `me`, with its own state in hand. */
async function open(path, me, query = {}, api = {}) {
  globalThis.__api = { getSites: async () => SITES, getUsers: async () => ({ users: USERS }), ...api };
  localStorage.setItem('user', JSON.stringify(me));
  const { default: page } = await vite.ssrLoadModule(`/resources/js/Pages/${path === '/users' ? 'Users' : 'Settings'}/Index.vue`);
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push({ path, query });
  let state;
  await renderToString(createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } }).use(router));
  await (state.load ?? state.loadSites)();
  const draw = async () => text(await renderToString(createSSRApp({ ...page, setup: () => state }).use(router)));
  return { state, router, draw, words: await draw() };
}
const RINA = { id: 1, name: 'Rina', email: 'rina@example.com', role: 'admin', sites: [] };
const answerer = async () => {
  const { useConfirm } = await vite.ssrLoadModule('/resources/js/Composables/useConfirm.js');
  return useConfirm();
};
globalThis.window = { location: { origin: 'https://web.example.com', href: '' } };

test('the page shows the accounts, the access per site, and one account', async () => {
  const { words } = await open('/users', RINA);
  assert.match(words, /5 akun .*Admin \( ?1 ?\) Rina \(Anda\) rina@example\.com Semua lokasi .*Tono tono@example\.com Belum diberi lokasi .*Tidak aktif/);
  assert.match(words, /Akses per lokasi .*IPAL A Budi , Sari .*IPAL D Hanya admin/);
  const budi = (await open('/users', RINA, { akun: '2' })).words;
  assert.match(budi, /Peran Viewer Melihat data.*Lokasi IPAL A PT A IPAL B PT A Dibuat 3 Jun 2026 Ubah akun Ganti password Nonaktifkan Hapus akun/);
  assert.match((await open('/users', RINA, { akun: '4' })).words, /Belum diberi lokasi, jadi tidak melihat data apa pun/);
  assert.match((await open('/users', RINA, { akun: '5' })).words, /Tidak aktif, tidak bisa masuk .*Aktifkan lagi/);
  const own = (await open('/users', RINA, { akun: '1' })).words;
  assert.match(own, /Admin, akun Anda .*Ubah akun .*Password Anda diganti di halaman Pengaturan/);
  assert.doesNotMatch(own, /Nonaktifkan Hapus akun|Ganti password/);
});

test('a new account opens with the sign-in data, once', async () => {
  const calls = [];
  const users = [...USERS];
  const { state, router, draw } = await open('/users', RINA, {}, {
    getUsers: async () => ({ users }),
    createUser: async (body) => {
      calls.push(body);
      if (calls.length === 1) throw { response: { status: 409, data: { detail: 'Email already in use' } } };
      users.push(user(9, body.name, body.role, body.site_uids));
      return { ok: true, id: 9 };
    },
  });
  await state.add();
  assert.match(await draw(), /Password awal .*Buatkan password .*Lokasi yang bisa dilihat .*Tanpa lokasi, akun ini bisa masuk tetapi tidak melihat data/);
  const payload = { name: 'Dewi', email: 'dewi@example.com', role: 'viewer', site_uids: ['A'], password: 'Rahasia1' };
  await state.create(payload);
  assert.deepEqual([state.saveError.value, state.form.value, state.handover.value], ['Email ini sudah dipakai akun lain.', 'new', null]);
  await state.create(payload);
  assert.deepEqual([router.currentRoute.value.query, state.form.value], [{ akun: '9' }, '']);
  assert.match(await draw(), /Berikan data masuk ini kepada Dewi .*Alamat: https:\/\/web\.example\.com\/login Email: dewi@example\.com Password: Rahasia1/);
  await state.mayLeave();
  await state.show('');
  await state.select('9');
  assert.doesNotMatch(await draw(), /Rahasia1/);
  assert.equal(signInText({ email: 'a@b.c', password: 'X' }, 'https://w'), 'Alamat: https://w/login\nEmail: a@b.c\nPassword: X');
});

test('an account is changed, closed and deleted, after a question where it cannot be undone', async () => {
  const calls = [];
  const api = { updateUser: async (...args) => { calls.push(['update', ...args]); }, deleteUser: async (id) => { calls.push(['delete', id]); } };
  const { state: question, answer } = await answerer();
  const { state, router } = await open('/users', RINA, { akun: '2' }, api);
  await state.openForm('edit');
  await state.saveChanges({ site_uids: ['A'] });
  await state.openForm('edit');
  await state.saveChanges({});                             // nothing changed: nothing is sent
  await state.openForm('password');
  await state.savePassword('Baru12345');
  assert.deepEqual(state.handover.value, { uid: '2', email: 'budi@example.com', password: 'Baru12345' });
  const closing = state.setActive(false);
  assert.match(question.value.message, /Nonaktifkan akun Budi\? Akun ini langsung keluar/);
  answer(false);
  await closing;
  const deleting = state.remove();
  assert.match(question.value.message, /Hapus akun Budi\? Namanya ikut hilang/);
  answer(true);
  await deleting;
  assert.deepEqual(calls, [['update', 2, { site_uids: ['A'] }], ['update', 2, { password: 'Baru12345' }], ['delete', 2]]);
  assert.deepEqual(router.currentRoute.value.query, {});
});

test('the own name changes in the menu at once', async () => {
  const api = { updateUser: async () => {}, updateProfile: async ({ name }) => ({ ok: true, name }) };
  const { state } = await open('/users', RINA, { akun: '1' }, api);
  await state.saveChanges({ name: 'Rina Dewi' });
  assert.deepEqual([state.me.value.name, JSON.parse(kept.user).name, state.me.value.role], ['Rina Dewi', 'Rina Dewi', 'admin']);
  const settings = (await open('/settings', RINA, {}, api)).state;
  settings.name.value = ' Rina S ';
  await settings.saveName();
  assert.deepEqual([settings.user.value.name, settings.name.value], ['Rina S', 'Rina S']);
});

test('the settings page shows what is true for this account', async () => {
  const viewer = { id: 2, name: 'Budi', email: 'budi@example.com', role: 'viewer', sites: ['B', 'A'], alarm_email: false };
  const { words } = await open('/settings', viewer);
  assert.match(words, /Peran Viewer .*Lokasi IPAL A, IPAL B Email, peran, dan lokasi diatur oleh admin.*Email alarm Belum aktif Alarm hanya tampil di halaman Alarm \. .*Dilihat per lokasi/);
  assert.doesNotMatch(words, /SMTP|Pengguna|Perangkat|WhatsApp|Interval/);
  assert.match((await open('/settings', { ...viewer, sites: [] })).words, /Belum diberi lokasi\. Hubungi admin/);
  assert.match((await open('/settings', viewer, {}, { getSites: async () => { throw new Error('x'); } }).catch(() => null))?.words ?? '', /2 lokasi/);
  const admin = (await open('/settings', { ...RINA, alarm_email: true })).words;
  assert.match(admin, /Lokasi Semua lokasi .*Aktif, dikirim ke rina@example\.com .*semua lokasi.*Akun dan akses lokasi/);
});

test('a changed password keeps this session and says what is wrong', async () => {
  const calls = [];
  let refusal = { response: { status: 400, data: {} } };
  const { state } = await open('/settings', RINA, {}, {
    changePassword: async (body) => { calls.push(body); if (refusal) throw refusal; return { access_token: 'baru', refresh_token: 'baru-r' }; },
  });
  const type = (current, next) => { state.current.value = current; state.next.value = next; return state.savePassword(); };
  await type('Lama12345', 'lemah');
  assert.match(state.wrong.value.next, /Minimal 8 karakter/);
  await type('Lama12345', 'Lama12345');
  assert.match(state.wrong.value.next, /masih sama/);
  assert.equal(calls.length, 0);
  await type('Lama12345', 'Baru12345');
  assert.deepEqual(state.wrong.value, { current: 'Password sekarang salah.' });
  refusal = null;
  await state.savePassword();
  assert.deepEqual([kept.access_token, kept.refresh_token, state.current.value, state.next.value], ['baru', 'baru-r', '', '']);
  assert.deepEqual(calls.at(-1), { current_password: 'Lama12345', new_password: 'Baru12345' });
});

test('signing in keeps the account as the server knows it, or nothing at all', async () => {
  const { useAuth } = await vite.ssrLoadModule('/resources/js/Composables/useAuth.js');
  const me = { id: 2, name: 'Budi Santoso', email: 'budi@example.com', role: 'viewer', site_uids: ['A'], alarm_email: false };
  for (const name of Object.keys(kept)) delete kept[name];
  globalThis.__api = { login: async () => ({ access_token: 't', refresh_token: 'r' }), getMe: async () => me };
  await useAuth().login({ email: 'budi@example.com', password: 'x' });
  assert.deepEqual(JSON.parse(kept.user), { id: 2, name: 'Budi Santoso', email: 'budi@example.com', role: 'viewer', alarm_email: false, sites: ['A'] });
  assert.ok(Number(kept.last_activity_at) > 0);

  // A site given and a role taken away while signed in count from the next page load.
  me.site_uids = ['A', 'B'];
  await useAuth().refreshUser();
  assert.deepEqual(useAuth().filterSitesByUser(SITES).map((item) => item.uid), ['A', 'B']);
  me.role = 'admin';
  await useAuth().refreshUser();
  assert.deepEqual([useAuth().isAdmin.value, useAuth().filterSitesByUser(SITES).length], [true, 4]);
  globalThis.__api.getMe = async () => { throw new Error('offline'); };
  await useAuth().refreshUser();                             // what was stored still counts
  assert.equal(useAuth().isAdmin.value, true);
  await assert.rejects(useAuth().login({}), /offline/);
  assert.deepEqual([kept.access_token, kept.refresh_token, kept.user], [undefined, undefined, undefined]);
});

test('the sign-in page says why it did not work', async () => {
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Auth/Login.vue');
  globalThis.window.location.search = '';
  let status;
  globalThis.__api = { login: async () => { throw status ? { response: { status, data: { detail: 'x' } } } : new Error('offline'); } };
  let state;
  await renderToString(createSSRApp({ setup: (props) => { state = page.setup(props, { expose: () => {} }); return () => null; } }));
  state.email.value = 'budi@example.com';
  state.password.value = 'x';
  const said = {};
  for (status of [401, 403, 422, 429, 500, null]) {
    await state.handleLogin();
    said[status] = state.errorMessage.value;
  }
  assert.match(said[401], /Email atau password salah/);
  assert.match(said[403], /dinonaktifkan/);
  assert.match(said[422], /penulisan email/);
  assert.match(said[429], /Tunggu satu menit/);
  assert.match(said[500], /Periksa koneksi/);
  assert.equal(said[500], said.null);
});
