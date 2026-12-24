import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createSSRApp } from 'vue';
import { renderToString } from '@vue/server-renderer';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const kept = {};
globalThis.localStorage = {
  getItem: (key) => kept[key] ?? null,
  setItem: (key, value) => { kept[key] = String(value); },
  removeItem: (key) => { delete kept[key]; },
};
globalThis.window = { location: { search: '', href: '/login' } };

let vite;
// Only the server is a stand-in.
const api = {
  name: 'login-api', enforce: 'pre',
  resolveId: (id) => (/\/useApi(\.js)?$/.test(id) ? '\0login:useApi' : null),
  load: (id) => (id === '\0login:useApi' ? 'export const useApi = () => globalThis.__api;' : null),
};
test.before(async () => {
  const [{ default: vue }, { createServer }] = await Promise.all([import('@vitejs/plugin-vue'), import('vite')]);
  vite = await createServer({
    appType: 'custom', configFile: false, logLevel: 'silent', plugins: [api, vue()],
    resolve: { alias: { '@': resolve(projectRoot, 'resources/js') } },
    root: projectRoot, server: { middlewareMode: true },
  });
});
test.after(async () => { await vite?.close(); });

async function open(search = '', answers = {}) {
  globalThis.window.location = { search, href: '/login' };
  globalThis.__api = { login: async () => ({ access_token: 't', refresh_token: 'r' }), getMe: async () => ({ id: 1, role: 'viewer', site_uids: [] }), ...answers };
  const { default: page } = await vite.ssrLoadModule('/resources/js/Pages/Auth/Login.vue');
  let state;
  await renderToString(createSSRApp({ setup: (props, context) => { state = page.setup(props, context); return () => null; } }));
  const html = () => renderToString(createSSRApp({ ...page, setup: () => state }));
  return { state, html };
}

test('the form can be filled in by a password manager', async () => {
  const html = await (await open()).html();
  assert.match(html, /<label for="email"[^>]*>Email<\/label>\s*<input id="email"[^>]*type="email"[^>]*autocomplete="username"/);
  assert.match(html, /<label for="password"[^>]*>Password<\/label>.*<input id="password"[^>]*type="password"[^>]*autocomplete="current-password"/s);
  assert.match(html, /<button type="submit"[^>]*>Masuk<\/button>/);
  assert.match(html, /Lupa password atau belum punya akun\?/);
  assert.doesNotMatch(html, /role="(status|alert)"/);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);   // the drawing says nothing
});

test('someone who was signed out is told why', async () => {
  assert.match(await (await open('?reason=idle')).html(), /role="status"[^>]*>Anda keluar otomatis karena 30 menit tidak ada aktivitas/);
  assert.match(await (await open('?reason=ended')).html(), /role="status"[^>]*>Sesi Anda sudah berakhir/);
  assert.doesNotMatch(await (await open('?reason=<b>x</b>')).html(), /role="status"|<b>x/);
});

test('signing in opens the dashboard, and is asked for once', async () => {
  const asked = [];
  let answer;
  const { state, html } = await open('', { login: (body) => { asked.push(body); return new Promise((done) => { answer = done; }); } });
  await state.handleLogin();
  assert.match(await html(), /role="alert"[^>]*>Isi email dan password Anda/);
  assert.equal(asked.length, 0);
  state.email.value = ' budi@example.com ';
  state.password.value = ' spasi ikut ';
  const going = state.handleLogin();
  await state.handleLogin();                          // a second click while the first is on its way
  assert.deepEqual(asked, [{ email: 'budi@example.com', password: ' spasi ikut ' }]);
  assert.match(await html(), /<button type="submit"[^>]* disabled[^>]*>Memeriksa…<\/button>/);
  answer({ access_token: 't', refresh_token: 'r' });
  await going;
  assert.deepEqual([globalThis.window.location.href, state.isLoading.value, state.errorMessage.value], ['/dashboard', true, '']);
});

test('a refusal leaves the form ready for another try', async () => {
  const { state } = await open('', { login: async () => { throw { response: { status: 401 } }; } });
  state.email.value = 'budi@example.com';
  state.password.value = 'salah';
  await state.handleLogin();
  assert.deepEqual([state.errorMessage.value, state.isLoading.value, state.email.value, globalThis.window.location.href],
    ['Email atau password salah.', false, 'budi@example.com', '/login']);
});
