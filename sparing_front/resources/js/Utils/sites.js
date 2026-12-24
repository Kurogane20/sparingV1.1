// The words and checks of the Lokasi page: where a site is, when its logger last
// sent, and the limits set for it.
import { columnLabel, columnUnit } from './history.js';
import { sinceDuration } from './loggerDiagnosis.js';
import { parseUTC } from './helpers.js';

const DAY = 24 * 60 * 60000;
export const ZONES = [
  { value: 'Asia/Jakarta', label: 'WIB (Sumatra, Jawa, Kalimantan Barat dan Tengah)' },
  { value: 'Asia/Makassar', label: 'WITA (Kalimantan Timur, Utara, Selatan, Sulawesi, Bali, Nusa Tenggara)' },
  { value: 'Asia/Jayapura', label: 'WIT (Maluku, Papua)' },
];
export const rowDomId = (uid) => `site-row-${uid}`;

const names = new Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' });
/** By name; the sites no longer watched come last. */
export const sortSites = (sites) => [...(sites ?? [])].sort((a, b) => (b.is_active - a.is_active) || names.compare(a.name, b.name));

// ── The last send ───────────────────────────────────────────────────

export function sentText(site, now = Date.now()) {
  if (!site.last_ingest_at) return 'Belum pernah mengirim data';
  const ago = sinceDuration(site.last_ingest_at, now);
  return ago === 'baru saja' ? 'Baru saja mengirim data' : `Kiriman terakhir ${ago} lalu`;
}
/** Loggers send every hour: a watched site without a send for a day needs a look. */
export const isSilent = (site, now = Date.now()) => (
  Boolean(site.is_active) && !(now - parseUTC(site.last_ingest_at).getTime() < DAY));

// ── Where it is ─────────────────────────────────────────────────────

/** 0, 0 lies in the sea off Africa: the old form saved it when nothing was filled in. */
export const hasPoint = (site) => (
  Number.isFinite(site?.lat) && Number.isFinite(site?.lon) && !(site.lat === 0 && site.lon === 0));
export const pointText = (site) => (hasPoint(site) ? [site.lat, site.lon].map((value) => Number(value.toFixed(6))).join(', ') : '');
export const mapLink = (site) => `https://www.google.com/maps/search/?api=1&query=${site.lat}%2C${site.lon}`;

const INDONESIA = { lat: [-11.5, 6.5], lon: [94.5, 141.5] };
const inside = (value, [low, high]) => value >= low && value <= high;

/** Reads "-6.17539, 106.82700" as Google Maps copies it. Empty text is no point. */
export function parsePoint(text) {
  const value = String(text ?? '').trim();
  if (!value) return { point: { lat: null, lon: null }, error: '' };
  const match = /^\(?\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*\)?$/.exec(value);
  if (!match) return { point: null, error: 'Tulis dua angka dengan titik desimal, misalnya -6.17539, 106.82700.' };
  const [lat, lon] = [Number(match[1]), Number(match[2])];
  if (inside(lat, INDONESIA.lat) && inside(lon, INDONESIA.lon)) return { point: { lat, lon }, error: '' };
  const swapped = inside(lon, INDONESIA.lat) && inside(lat, INDONESIA.lon);
  return { point: null, error: swapped ? 'Urutannya terbalik: lintang dulu, baru bujur.' : 'Titik ini berada di luar Indonesia.' };
}

// ── The form ────────────────────────────────────────────────────────

export const siteForm = (site) => ({
  uid: site?.uid ?? '', name: site?.name ?? '', company_name: site?.company_name ?? '',
  point: pointText(site), timezone: site?.timezone ?? 'Asia/Jakarta', is_active: site?.is_active ?? true,
});

export function siteErrors(form, { isNew = false, uids = [] } = {}) {
  const errors = {};
  const uid = form.uid.trim();
  if (isNew && !/^[A-Za-z0-9._-]{1,64}$/.test(uid)) errors.uid = uid ? 'Hanya huruf, angka, titik, garis bawah, dan tanda hubung.' : 'Isi UID yang dipakai logger.';
  else if (isNew && uids.includes(uid)) errors.uid = 'UID ini sudah dipakai lokasi lain.';
  if (!form.name.trim()) errors.name = 'Isi nama lokasi.';
  if (!form.company_name.trim()) errors.company_name = 'Isi nama perusahaan.';
  const { error } = parsePoint(form.point);
  if (error) errors.point = error;
  return errors;
}

/** What to send: everything for a new site, only the changes for an existing one. */
export function sitePayload(form, site = null) {
  const { uid, point, ...rest } = form;
  const next = { ...rest, name: form.name.trim(), company_name: form.company_name.trim(), ...parsePoint(point).point };
  if (!site) return { uid: uid.trim(), ...next };
  // An untouched coordinate stays as stored; a stored 0, 0 is cleared.
  if (hasPoint(site) && point.trim() === pointText(site)) { delete next.lat; delete next.lon; }
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== (site[key] ?? null)));
}

// ── Limits ──────────────────────────────────────────────────────────
// `danger_*` is the legal limit (baku mutu), `warning_*` the early warning before it.

export const LIMIT_KEYS = ['danger_min', 'danger_max', 'warning_min', 'warning_max'];
const WATER = ['ph', 'tss', 'cod', 'nh3n', 'temp'];
const AIR = ['noise', 'pm25', 'pm10'];

const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 });
const shown = (value) => (value == null ? '' : decimal.format(value));

/** "6,5", "6.5" and "1.000" (a thousand) as people type them here; null when empty, NaN when not a number. */
export function readNumber(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(value)) return Number(value.replaceAll('.', '').replace(',', '.'));
  return /^-?\d+([.,]\d+)?$/.test(value) ? Number(value.replace(',', '.')) : NaN;
}

/** One row per parameter, water first; those of an air station only when they have a rule. */
export function limitRows(rules) {
  const byField = Object.fromEntries((rules ?? []).map((rule) => [rule.field, rule]));
  const more = Object.keys(byField).filter((field) => !WATER.includes(field) && !AIR.includes(field));
  return [...WATER, ...more, ...AIR.filter((field) => byField[field])].map((field) => {
    const rule = byField[field] ?? null;
    const stored = Object.fromEntries(LIMIT_KEYS.map((key) => [key, rule?.is_active === false ? null : rule?.[key] ?? null]));
    return {
      field, label: columnLabel(field), unit: columnUnit(field), rule, stored, air: AIR.includes(field),
      // Only pH is limited from below, unless someone set it for another one.
      lower: field === 'ph' || stored.danger_min != null || stored.warning_min != null,
      values: Object.fromEntries(LIMIT_KEYS.map((key) => [key, shown(stored[key])])),
    };
  });
}

export function limitError(row) {
  const [low, high, earlyLow, earlyHigh] = LIMIT_KEYS.map((key) => readNumber(row.values[key]));
  const filled = [low, high, earlyLow, earlyHigh].filter((value) => value !== null);
  if (filled.some(Number.isNaN)) return 'Isi dengan angka, misalnya 6,5.';
  if (row.field === 'ph' && filled.some((value) => value < 0 || value > 14)) return 'pH berkisar 0 sampai 14.';
  if (row.field !== 'temp' && filled.some((value) => value < 0)) return 'Angkanya tidak boleh negatif.';
  const both = (a, b) => a !== null && b !== null;
  if ((both(low, high) && low >= high) || (both(earlyLow, earlyHigh) && earlyLow >= earlyHigh)) return 'Batas bawah harus lebih kecil dari batas atas.';
  if ((both(low, earlyLow) && earlyLow < low) || (both(earlyHigh, high) && earlyHigh > high)) return 'Peringatan dini harus berada di dalam baku mutu.';
  return '';
}

/** The rules to write: {field, id, body}; `id` is null for a parameter without one. */
export function limitChanges(rows) {
  return rows.flatMap((row) => {
    const body = Object.fromEntries(LIMIT_KEYS.map((key) => [key, readNumber(row.values[key])]));
    if (LIMIT_KEYS.every((key) => Object.is(body[key], row.stored[key]))) return [];
    return [{ field: row.field, id: row.rule?.id ?? null, body: { ...body, is_active: true } }];
  });
}

/** "6–9", "200" or "belum diatur", for those who only read. */
export function limitWords(row, kind) {
  const [low, high] = [row.stored[`${kind}_min`], row.stored[`${kind}_max`]];
  if (low != null && high != null) return `${shown(low)}–${shown(high)}`;
  if (high != null) return shown(high);
  return low != null ? `paling rendah ${shown(low)}` : 'belum diatur';
}

/** True while every water limit is still the number a new site starts with. */
export const allDefault = (rules) => {
  const water = (rules ?? []).filter((rule) => WATER.includes(rule.field));
  return water.length > 0 && water.every((rule) => rule.is_default);
};
