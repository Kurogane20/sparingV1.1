// The words and checks of the Perangkat page: what is installed at a site, the
// maintenance recorded for it, and what comes next.
import { FIELD_LABELS, localDateISO } from './dashboardStatus.js';
import { formatDate, parseUTC } from './helpers.js';
import { columnUnit, dayCount, isRange, periodBounds } from './history.js';
import { readNumber } from './sites.js';

export const SENSOR_FIELDS = ['ph', 'tss', 'cod', 'nh3n', 'debit'];
// `next`: work that comes back, so it can have a next date.
export const KINDS = [
  { key: 'calibration', label: 'Kalibrasi', next: true },
  { key: 'cleaning', label: 'Pembersihan', next: true },
  { key: 'inspection', label: 'Pemeriksaan', next: true },
  { key: 'repair', label: 'Perbaikan', next: false },
  { key: 'note', label: 'Catatan', next: false },
];
export const NEXT = [
  { value: '', label: 'Tanpa jadwal' }, { value: '1', label: '1 bulan lagi' }, { value: '3', label: '3 bulan lagi' },
  { value: '6', label: '6 bulan lagi' }, { value: '12', label: '1 tahun lagi' }, { value: 'date', label: 'Pilih tanggal' },
];
const SOON = 14;   // days ahead that already stand out
const kindOf = (key) => KINDS.find((kind) => kind.key === key) ?? { key, label: key, next: false };
export const rowDomId = (uid) => `equipment-row-${uid}`;

// ── What is installed ───────────────────────────────────────────────

/** "pH", "Logger" or the name someone gave it. */
export const thingLabel = (thing) => (
  FIELD_LABELS[thing.field] ?? (thing.sends_data && thing.name === thing.serial_no ? 'Logger' : thing.name));
/** The model as someone typed it; the server fills this word in for a logger it meets for the first time. */
export const modelText = (device) => (device?.model && device.model !== 'Auto-provisioned' ? device.model : '');
/** "Kalibrasi pH", "Pemeriksaan logger". */
export function workText(kind, thing) {
  const label = thingLabel(thing);
  return `${kindOf(kind).label} ${label === 'Logger' ? 'logger' : label}`;
}

/** Each site with its sensors (those the logger reads or someone registered), other equipment and next dates. */
export function buildSites(sites, devices, statuses, now = Date.now()) {
  const names = new Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' });
  return (sites ?? []).map((site) => {
    const own = (devices ?? []).filter((device) => device.site_uid === site.uid);
    const active = own.filter((device) => device.is_active);
    const status = (statuses ?? []).find((row) => row.site_uid === site.uid);
    const zone = site.timezone || 'Asia/Jakarta';
    const today = localDateISO(zone, new Date(now));
    return {
      uid: site.uid, name: site.name, timezone: zone, is_active: site.is_active !== false,
      sensors: SENSOR_FIELDS
        .map((field) => ({ field, device: active.find((device) => device.field === field) ?? null, fitted: status?.[`${field}_ok`] != null }))
        .filter((sensor) => sensor.device || sensor.fitted),
      others: active.filter((device) => !device.field).sort((a, b) => (b.sends_data - a.sends_data) || names.compare(a.name, b.name)),
      retired: own.filter((device) => !device.is_active),
      due: active.flatMap((device) => (device.due ?? []).map(({ type, at }) => ({
        type, at, device, text: workText(type, device),
        date: formatDate(at, false, zone), days: dayCount({ from: today, to: localDateISO(zone, parseUTC(at)) }) - 1,
      }))).sort((a, b) => a.days - b.days),
    };
  }).sort((a, b) => (b.is_active - a.is_active) || ((a.due[0]?.days ?? Infinity) - (b.due[0]?.days ?? Infinity) || 0) || names.compare(a.name, b.name));
}

/** "pH, TSS dan Debit" as the row says it. */
export const sensorNames = (site) => site.sensors.map((sensor) => FIELD_LABELS[sensor.field]).join(', ') || 'Sensor belum dicatat';

// ── What comes next ─────────────────────────────────────────────────

export const dueTone = (due) => (due.days < 0 ? 'late' : due.days <= SOON ? 'soon' : 'later');
export function dueWhen({ days, date }) {
  if (days < 0) return `lewat ${-days} hari`;
  if (days <= 1) return days ? 'besok' : 'hari ini';
  return days <= 30 ? `${days} hari lagi` : date;
}
/** The one line a site gets in the list. */
export function siteDue(site) {
  const late = site.due.filter((due) => due.days < 0).length;
  if (late > 1) return { text: `${late} perawatan lewat jadwal`, tone: 'late' };
  const [first] = site.due;
  return first ? { text: `${first.text} ${dueWhen(first)}`, tone: dueTone(first) } : { text: 'Belum ada jadwal', tone: 'none' };
}
/** All dates of all watched sites: [{key, label, items}], the overdue first. */
export function schedule(sites) {
  const items = sites.filter((site) => site.is_active)
    .flatMap((site) => site.due.map((due) => ({ ...due, site }))).sort((a, b) => a.days - b.days);
  const group = (key, label, holds) => ({ key, label, items: items.filter((item) => holds(item.days)) });
  return [
    group('late', 'Lewat jadwal', (days) => days < 0), group('month', '30 hari ke depan', (days) => days >= 0 && days <= 30),
    group('later', 'Sesudah itu', (days) => days > 30),
  ].filter(({ items: found }) => found.length);
}

// ── Recording maintenance ───────────────────────────────────────────

/** What a record can be about; `id` is null for a sensor that is not registered yet. */
export const targets = (site) => [
  ...site.sensors.map(({ field, device }) => ({ key: field, field, id: device?.id ?? null, device, label: FIELD_LABELS[field] })),
  ...site.others.map((device) => ({ key: String(device.id), field: null, id: device.id, device, label: thingLabel(device) })),
];
/** A logger is not calibrated, its sensors are. */
export const kindsFor = (target) => KINDS.filter((kind) => kind.key !== 'calibration' || !target || target.field);

export function addMonths(date, months) {
  const [year, month, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0));   // 31 Jan + 1 month is the last of Feb
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** The interval used last time, so a routine goes on by itself: "3", or '' without one. A few days off still counts. */
export function usualNext(device, type, zone) {
  const due = device?.due?.find((item) => item.type === type);
  if (!due || !device.last_done?.[type]) return '';
  const [from, to] = [device.last_done[type], due.at].map((ts) => localDateISO(zone, parseUTC(ts)));
  const off = (months) => Math.abs(dayCount({ from: addMonths(from, months), to }) - 1);
  return NEXT.find(({ value }) => Number(value) && off(Number(value)) <= 5)?.value ?? '';
}

export function recordForm(site, key = '', now = Date.now()) {
  const target = targets(site).find((item) => item.key === key) ?? null;
  const type = target && !target.field ? 'inspection' : 'calibration';
  return {
    target: target?.key ?? '', type, date: localDateISO(site.timezone, new Date(now)),
    before: '', after: '', notes: '', next: usualNext(target?.device, type, site.timezone), nextDate: '',
  };
}

/** The next date the form asks for, or ''. */
export function nextOf(form) {
  if (!kindOf(form.type).next || !form.next) return '';
  if (form.next === 'date') return form.nextDate;
  return isRange(form.date, form.date) ? addMonths(form.date, Number(form.next)) : '';
}

export function recordErrors(form, site, now = Date.now()) {
  const errors = {};
  if (!form.target) errors.target = 'Pilih alat yang dirawat.';
  if (!isRange(form.date, form.date)) errors.date = 'Isi tanggalnya.';
  else if (form.date > localDateISO(site.timezone, new Date(now))) errors.date = 'Tanggalnya belum tiba. Catat setelah dikerjakan.';
  if (form.type === 'calibration' && [form.before, form.after].some((value) => Number.isNaN(readNumber(value)))) errors.reading = 'Isi dengan angka, misalnya 6,8.';
  if (['repair', 'note'].includes(form.type) && !form.notes.trim()) errors.notes = form.type === 'repair' ? 'Tulis apa yang diperbaiki.' : 'Tulis catatannya.';
  if (kindOf(form.type).next && form.next === 'date' && !(isRange(form.nextDate, form.nextDate) && form.nextDate > form.date)) errors.next = 'Pilih tanggal setelah perawatan ini.';
  return errors;
}

/** Noon on the site's own clock: the day stays the same in every Indonesian zone. */
const noon = (date, zone) => new Date(Date.parse(periodBounds({ from: date, to: date }, zone).date_from) + 12 * 3600000).toISOString();
export function recordPayload(form, zone) {
  const next = nextOf(form);
  const reading = (value) => (form.type === 'calibration' ? readNumber(value) : null);
  return {
    type: form.type, performed_at: noon(form.date, zone), next_due_at: next ? noon(next, zone) : null,
    notes: form.notes.trim() || null, before_value: reading(form.before), after_value: reading(form.after),
  };
}

const decimal = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 });
/** "Bacaan 7,4 menjadi 7 (−0,4)" of a calibration, or ''. */
export function readingWords({ before_value: before, after_value: after, offset, field }) {
  const unit = field && columnUnit(field) ? ` ${columnUnit(field)}` : '';
  if (before != null && after != null) return `Bacaan ${decimal.format(before)} menjadi ${decimal.format(after)}${unit}${offset ? ` (${offset > 0 ? '+' : '−'}${decimal.format(Math.abs(offset))})` : ''}`;
  if (before != null) return `Bacaan sebelumnya ${decimal.format(before)}${unit}`;
  return after != null ? `Bacaan sesudahnya ${decimal.format(after)}${unit}` : '';
}

// ── The data of a thing ─────────────────────────────────────────────

/** `kind` is a parameter for a sensor, 'other' for the rest. */
export const deviceForm = (device, kind = 'other') => ({
  kind: device ? device.field ?? 'other' : kind, name: device && !device.field ? device.name : '',
  model: modelText(device), serial_no: device?.serial_no ?? '', modbus_addr: device?.field ? String(device.modbus_addr ?? '') : '',
});

export function deviceErrors(form) {
  const errors = {};
  if (form.kind === 'other' && !form.name.trim()) errors.name = 'Isi nama alatnya.';
  const address = form.modbus_addr.trim();
  if (address && !(/^\d+$/.test(address) && Number(address) >= 1 && Number(address) <= 247)) errors.modbus_addr = 'Alamat Modbus antara 1 dan 247.';
  return errors;
}

const sensorName = (field) => `Sensor ${FIELD_LABELS[field]}`;
/** What to send: everything for a new thing, only the changes for one that exists. */
export function devicePayload(form, device = null) {
  const sensor = form.kind !== 'other';
  const values = (source) => ({
    ...(sensor ? { modbus_addr: Number(source.modbus_addr.trim()) || null } : { name: source.name.trim() }),
    model: source.model.trim() || null, serial_no: source.serial_no.trim() || null,
  });
  const next = values(form);
  if (!device) return sensor ? { field: form.kind, name: sensorName(form.kind), ...next } : next;
  const before = values(deviceForm(device));
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== before[key]));
}
/** Enough to register a sensor when its first record is written. */
export const bareSensor = (field) => ({ field, name: sensorName(field) });
