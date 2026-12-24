// Accounts on the Pengguna and Pengaturan pages: who sees which site, forms and passwords.
import { formatDate } from './helpers.js';

// What a role may do, as the server enforces it (require_roles in sparing_api).
export const ROLES = [
  { key: 'viewer', label: 'Viewer', can: 'Melihat data, alarm, dan laporan lokasinya. Tidak bisa mengubah apa pun.' },
  { key: 'operator', label: 'Operator', can: 'Seperti viewer, ditambah menindaklanjuti alarm, mengatur baku mutu dan data lokasi, serta mencatat perawatan.' },
  { key: 'admin', label: 'Admin', can: 'Melihat dan mengatur semua lokasi, mengelola akun dan kunci logger, serta menghapus lokasi dan alat.' },
];
export const roleOf = (key) => ROLES.find((role) => role.key === key) ?? { key, label: key ?? '', can: '' };

export const rowDomId = (uid) => `account-row-${uid}`;
const names = new Intl.Collator('id', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => names.compare(a.name, b.name);

/** The accounts with the sites they see, by name. `uid` is the id as it stands in the URL. */
export function buildAccounts(users, sites) {
  return (users ?? []).map((user) => ({
    ...user, uid: String(user.id),
    sites: (sites ?? []).filter((site) => user.site_uids.includes(site.uid)).sort(byName),
  })).sort(byName);
}

/** What the row says about access. An account without a site signs in and finds nothing. */
export function accessText(account) {
  if (account.role === 'admin') return { text: 'Semua lokasi', tone: 'plain' };
  if (!account.sites.length) return { text: 'Belum diberi lokasi', tone: account.is_active ? 'late' : 'plain' };
  return { text: account.sites.length > 2 ? `${account.sites.length} lokasi` : account.sites.map((site) => site.name).join(', '), tone: 'plain' };
}

/** The list in parts: the roles, then the accounts that cannot sign in. */
export function groupAccounts(accounts, search = '') {
  const words = search.trim().toLowerCase();
  const found = accounts.filter((account) => (
    !words || [account.name, account.email, ...account.sites.map((site) => site.name)].some((text) => text.toLowerCase().includes(words))));
  return [
    ...[...ROLES].reverse().map((role) => ({ key: role.key, label: role.label, items: found.filter((account) => account.is_active && account.role === role.key) })),
    { key: 'off', label: 'Tidak aktif', items: found.filter((account) => !account.is_active) },
  ].filter((group) => group.items.length);
}

/** Per site the accounts that can open it, next to the admins who open them all. */
export const accessBySite = (sites, accounts) => [...(sites ?? [])].sort(byName).map((site) => ({
  ...site, accounts: accounts.filter((account) => account.is_active && account.role !== 'admin' && account.site_uids.includes(site.uid)),
}));

export const madeOn = (account) => formatDate(account.created_at);

// ── Passwords ───────────────────────────────────────────────────────

export const PASSWORD_RULE = 'Minimal 8 karakter, dengan huruf kapital dan angka.';
export const passwordError = (text) => (
  text.length < 8 || text.length > 128 || !/[A-Z]/.test(text) || !/[0-9]/.test(text) ? PASSWORD_RULE : '');

// Without the characters that are mistaken for each other when read aloud or copied by hand.
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** A random password in groups of four, such as "kT7m-Qx3p-9fRw". */
export function makePassword() {
  let text = '';
  while (passwordError(text)) {
    text = [...crypto.getRandomValues(new Uint32Array(12))].map((n) => LETTERS[n % LETTERS.length]).join('').replace(/.{4}(?=.)/g, '$&-');
  }
  return text;
}

/** What the admin passes on to the owner of a new account or password. */
export const signInText = ({ email, password }, origin) => `Alamat: ${origin}/login\nEmail: ${email}\nPassword: ${password}`;

// ── Forms ───────────────────────────────────────────────────────────

export const accountForm = (account) => ({
  name: account?.name ?? '', email: account?.email ?? '', role: account?.role ?? 'viewer',
  site_uids: [...(account?.site_uids ?? [])].sort(), password: '',
});
export function accountErrors(form, { isNew = false } = {}) {
  const errors = {};
  if (!form.name.trim()) errors.name = 'Isi namanya.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = 'Isi email yang lengkap, misalnya nama@perusahaan.com.';
  if (isNew && passwordError(form.password)) errors.password = PASSWORD_RULE;
  return errors;
}
/** Everything for a new account, only what changed for one that exists. */
export function accountPayload(form, account = null) {
  const sites = form.role === 'admin' ? [] : [...form.site_uids].sort();
  const all = { name: form.name.trim(), email: form.email.trim(), role: form.role, site_uids: sites };
  if (!account) return { ...all, password: form.password };
  const before = accountForm(account);
  return Object.fromEntries(Object.entries(all).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
}
