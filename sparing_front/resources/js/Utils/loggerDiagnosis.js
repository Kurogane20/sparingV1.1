// Presentation helpers for the Logger page (logger-diagnosis spec, Bagian 4).
// The server decides the diagnosis and cuts it per role; these only format it.
import { parseUTC, zoneAbbr } from './helpers.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_MS = 86400000;

export const STATE_META = {
  down: { label: 'Mati', dot: 'bg-breach', text: 'text-breach' },
  problem: { label: 'Bermasalah', dot: 'bg-breach', text: 'text-breach' },
  attention: { label: 'Perhatian', dot: 'bg-[#C98A1B]', text: 'text-[#8A5A00]' },
  unknown: { label: 'Tidak diketahui', dot: 'bg-idle', text: 'text-muted' },
  normal: { label: 'Normal', dot: 'bg-ok', text: 'text-ok' },
};

const SUMMARY_WORDS = [
  ['normal', 'normal'], ['attention', 'perhatian'], ['problem', 'bermasalah'],
  ['down', 'mati'], ['unknown', 'tidak diketahui'],
];

export function summaryText(rows) {
  const counts = {};
  for (const row of rows ?? []) counts[row.state] = (counts[row.state] ?? 0) + 1;
  const parts = SUMMARY_WORDS.filter(([key]) => counts[key]).map(([key, word]) => `${counts[key]} ${word}`);
  return parts.length ? parts.join(' · ') : 'Belum ada logger';
}

// Incident kinds as the history list names them.
export const KIND_LABELS = {
  down: 'Logger tidak terjangkau',
  rejected: 'Data ditolak server',
  rejected_partial: 'Sebagian kiriman ditolak',
  no_telemetry: 'Telemetri tidak aktif',
  send_fail_mm: 'Kirim ke MM gagal',
  send_fail_klhk: 'Kirim ke KLHK gagal',
  unstable_power: 'Sering mati mendadak',
  device_disk: 'Penyimpanan hampir penuh',
  device_temp: 'Logger terlalu panas',
};

// Alarm fields of category "logger", for the Alarm page and the bell.
export const LOGGER_FIELD_LABELS = {
  logger_down: 'Logger tidak terjangkau',
  rejected: 'Data ditolak server',
  rejected_partial: 'Sebagian kiriman ditolak server',
  no_telemetry: 'Telemetri logger tidak aktif',
  send_fail_mm: 'Kirim ke server MM gagal',
  send_fail_klhk: 'Kirim ke KLHK gagal',
  unstable_power: 'Logger sering mati mendadak',
  device_disk: 'Penyimpanan logger hampir penuh',
  device_temp: 'Logger terlalu panas',
};
const SENSOR_NAMES = { ph: 'pH', tss: 'TSS', debit: 'Debit', cod: 'COD', nh3n: 'NH3-N' };

export function loggerAlertTitle(alert) {
  const field = alert?.field || '';
  if (LOGGER_FIELD_LABELS[field]) return LOGGER_FIELD_LABELS[field];
  if (field.startsWith('sensor_')) {
    const key = field.slice(7);
    return `Sensor ${SENSOR_NAMES[key] || key.toUpperCase()} gagal dibaca`;
  }
  return 'Kejadian logger';
}

export function durationText(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total < 1) return 'kurang dari 1 menit';
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  if (days) return hours ? `${days} hari ${hours} jam` : `${days} hari`;
  if (hours) return mins ? `${hours} jam ${mins} menit` : `${hours} jam`;
  return `${mins} menit`;
}

// Readings lost by an ended `down` incident; a single missing reading is boundary
// rounding, not a loss. The share that caught up is already in the cause sentence.
export function missingReadings(incident) {
  if (incident?.kind !== 'down' || !incident.ended_at || !incident.data_expected) return 0;
  const missing = incident.data_expected - Math.min(incident.data_recovered ?? 0, incident.data_expected);
  return missing > 1 ? missing : 0;
}

export function recoveryText(incident) {
  const missing = missingReadings(incident);
  return missing ? `${missing} bacaan hilang` : '';
}

// The site's UTC offset in ms. Indonesian zones have no DST, so one offset
// holds for the whole 30 days.
function zoneOffsetMs(timeZone, at) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at);
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return wall - Math.floor(at.getTime() / 1000) * 1000;
  } catch {
    return 7 * 3600 * 1000; // WIB, like the backend's fallback
  }
}

export function dayLabel(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

// `down` incidents as [start, end] ms spans, overlaps merged so time counts once
// (a down reopened after a telemetry-only spell overlaps the first one).
function mergedDownSpans(incidents, now) {
  return (incidents ?? [])
    .filter((incident) => incident?.kind === 'down')
    .map((incident) => [
      parseUTC(incident.started_at).getTime(),
      incident.ended_at ? parseUTC(incident.ended_at).getTime() : now,
    ])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((a, b) => a[0] - b[0])
    .reduce((merged, span) => {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
      else merged.push([...span]);
      return merged;
    }, []);
}

// One cell per local day (oldest first): minutes of `down` incidents that day.
// Days before the site was registered (`createdAt`) are "belum terdaftar".
export function dayStrip(incidents, { days = 30, timeZone = 'Asia/Jakarta', now = Date.now(), createdAt = null } = {}) {
  const offset = zoneOffsetMs(timeZone, new Date(now));
  const todayStart = Math.floor((now + offset) / DAY_MS) * DAY_MS - offset; // local midnight, in UTC ms
  const spans = mergedDownSpans(incidents, now);
  const created = createdAt ? parseUTC(createdAt).getTime() : NaN;
  const createdDay = Number.isFinite(created) ? Math.floor((created + offset) / DAY_MS) * DAY_MS - offset : -Infinity;

  const cells = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const dayStart = todayStart - back * DAY_MS;
    const date = new Date(dayStart + offset).toISOString().slice(0, 10);
    const label = dayLabel(date);
    if (dayStart < createdDay) {
      cells.push({ date, label, minutes: 0, level: 'before', text: `${label}: belum terdaftar` });
      continue;
    }
    const dayEnd = Math.min(dayStart + DAY_MS, now); // today counts only up to now
    let ms = 0;
    for (const [start, end] of spans) ms += Math.max(0, Math.min(end, dayEnd) - Math.max(start, dayStart));
    const minutes = Math.min(1440, Math.round(ms / 60000));
    const whole = minutes * 60000 >= dayEnd - dayStart - 10 * 60000;
    const level = minutes === 0 ? 'none' : minutes < 60 ? 'short' : whole ? 'full' : 'long';
    cells.push({
      date, label, minutes, level,
      text: minutes ? `${label}: gangguan ${durationText(minutes)}` : `${label}: tanpa gangguan`,
    });
  }
  return cells;
}

// How long a state has lasted, for "Mati · 4 hari 7 jam".
export function sinceDuration(since, now = Date.now()) {
  const start = since ? parseUTC(since).getTime() : NaN;
  if (!Number.isFinite(start)) return '';
  const minutes = Math.max(0, Math.floor((now - start) / 60000));
  if (minutes < 1) return 'baru saja';
  if (minutes < 60) return `${minutes} menit`;
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} jam ${rest} menit` : `${hours} jam`;
  }
  const days = Math.floor(minutes / 1440);
  if (days < 7) {
    const hours = Math.floor((minutes % 1440) / 60);
    return hours ? `${days} hari ${hours} jam` : `${days} hari`;
  }
  if (days < 90) return `${days} hari`;
  return `${Math.floor(days / 30)} bulan`;
}

// One string: a space before a v-if'd node would be dropped by the template compiler.
export function statusText(row, now = Date.now()) {
  const meta = STATE_META[row?.state] ?? STATE_META.unknown;
  const duration = row?.state && row.state !== 'normal' && row.since ? sinceDuration(row.since, now) : '';
  return duration ? `${meta.label} · ${duration}` : meta.label;
}

// Local calendar parts of an instant on the site's clock.
function localParts(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')), clock: `${get('hour')}:${get('minute')}` };
}

function dayText(p, currentYear) {
  return `${p.day} ${MONTHS[p.month - 1]}${p.year === currentYear ? '' : ` ${p.year}`}`;
}

// "24 Nov 03:37 WITA" on the site's clock; the year only when it is not this year.
export function localTimeText(ts, { timeZone = 'Asia/Jakarta', now = Date.now() } = {}) {
  const ms = ts ? parseUTC(ts).getTime() : NaN;
  if (!Number.isFinite(ms)) return '—';
  const p = localParts(ms, timeZone);
  const zone = zoneAbbr(timeZone, new Date(ms));
  return `${dayText(p, localParts(now, timeZone).year)} ${p.clock}${zone ? ` ${zone}` : ''}`;
}

// "19 Nov 00:26–00:52 WITA", "15 Nov 14:34 – 16 Nov 01:02 WITA", "24 Nov 03:37 WITA – sekarang".
export function compactRange(start, end, { timeZone = 'Asia/Jakarta', now = Date.now() } = {}) {
  const s = start ? parseUTC(start).getTime() : NaN;
  if (!Number.isFinite(s)) return '—';
  if (!end) return `${localTimeText(start, { timeZone, now })} – sekarang`;
  const e = parseUTC(end).getTime();
  if (!Number.isFinite(e)) return localTimeText(start, { timeZone, now });
  const currentYear = localParts(now, timeZone).year;
  const a = localParts(s, timeZone);
  const b = localParts(e, timeZone);
  const zone = zoneAbbr(timeZone, new Date(s));
  const z = zone ? ` ${zone}` : '';
  if (a.year === b.year && a.month === b.month && a.day === b.day) return `${dayText(a, currentYear)} ${a.clock}–${b.clock}${z}`;
  return `${dayText(a, currentYear)} ${a.clock} – ${dayText(b, currentYear)} ${b.clock}${z}`;
}

// The last `days` of disruptions: how many, how long the logger was down (overlaps
// once, clipped to the window), and how many readings were lost.
export function historySummary(incidents, { now = Date.now(), days = 30 } = {}) {
  const windowStart = now - days * DAY_MS;
  const inWindow = (incidents ?? []).filter((incident) => {
    const end = incident?.ended_at ? parseUTC(incident.ended_at).getTime() : now;
    return Number.isFinite(end) && end > windowStart;
  });
  const downMs = mergedDownSpans(inWindow, now)
    .reduce((total, [start, end]) => total + Math.max(0, Math.min(end, now) - Math.max(start, windowStart)), 0);
  return {
    count: inWindow.length,
    downMinutes: Math.round(downMs / 60000),
    lostReadings: inWindow.reduce((total, incident) => total + missingReadings(incident), 0),
  };
}

export function historyText({ count, downMinutes, lostReadings }) {
  if (!count) return 'Tidak ada gangguan dalam 30 hari terakhir.';
  const parts = [`${count} gangguan`];
  if (downMinutes) parts.push(`total ${durationText(downMinutes)}`);
  if (lostReadings) parts.push(`${lostReadings} bacaan hilang`);
  return parts.join(' · ');
}

// Finding codes as the panel names them (incident kinds + the sensor finding).
export const FINDING_LABELS = { ...KIND_LABELS, sensor: 'Sensor gagal dibaca' };

const EVENT_LABELS = {
  started: 'Logger menyala',
  stopping: 'Logger berhenti (normal)',
  stopped: 'Logger berhenti',
  sensor_fail: 'Sensor gagal dibaca',
  sensor_recover: 'Sensor pulih',
  net_down: 'Internet terputus',
  net_up: 'Internet tersambung',
  send_fail: 'Gagal kirim data',
  opstatus_change: 'Status operasional berubah',
  buffer_high: 'Antrean data menumpuk',
};

// One logger event in words; an unclean start is `bad`.
export function eventText(event) {
  const label = EVENT_LABELS[event?.type] ?? 'Kejadian';
  const raw = event?.detail ?? '';
  const clean = event?.type === 'started' ? /previous_shutdown_clean=(\w+)/i.exec(raw)?.[1].toLowerCase() : null;
  if (clean) {
    // Anything but true/false (the very first start) says nothing about a shutdown.
    const words = { true: 'shutdown sebelumnya bersih', false: 'shutdown sebelumnya TIDAK bersih' };
    return { label, detail: words[clean] ?? '', bad: clean === 'false' };
  }
  // The logger writes "gagal kirim: MM+KLHK"; the label already says it failed.
  if (event?.type === 'send_fail') return { label, detail: raw.replace(/^gagal kirim:\s*/i, '').replace(/\s*\+\s*/g, ' + '), bad: false };
  return { label, detail: raw, bad: false };
}

// Newest-first events with consecutive repeats (same type and detail) folded into
// one group; works on the concatenation of several pages.
export function groupEvents(events) {
  const groups = [];
  for (const event of events ?? []) {
    const last = groups[groups.length - 1];
    const detail = event?.detail ?? '';
    if (last && last.type === event?.type && last.detail === detail) {
      last.count += 1;
      last.firstTs = event.ts;
      last.ids.push(event.id);
    } else {
      groups.push({ key: event?.id, type: event?.type, detail, count: 1, lastTs: event?.ts, firstTs: event?.ts, ids: [event?.id] });
    }
  }
  return groups;
}

const ROW_GROUPS = [
  { key: 'down', label: 'Mati', states: ['down'] },
  { key: 'problem', label: 'Bermasalah', states: ['problem'] },
  { key: 'attention', label: 'Perhatian', states: ['attention', 'unknown'] },
  { key: 'normal', label: 'Normal', states: ['normal'] },
];

// The list's groups, worst first; a state the page does not know counts as attention.
export function groupRows(rows) {
  const groups = ROW_GROUPS.map((group) => ({ key: group.key, label: group.label, rows: [] }));
  for (const row of rows ?? []) {
    const index = ROW_GROUPS.findIndex((group) => group.states.includes(row?.state));
    groups[index === -1 ? 2 : index].rows.push(row);
  }
  return groups.filter((group) => group.rows.length);
}

// Tabs a row's role may see: the server cut `device` (operator+) and `tech` (admin).
export function panelTabs(row) {
  return [
    { key: 'ringkasan', label: 'Ringkasan' },
    { key: 'riwayat', label: 'Riwayat' },
    { key: 'klhk', label: 'KLHK' },
    ...(row?.device ? [{ key: 'perangkat', label: 'Perangkat' }] : []),
    ...(row?.tech ? [{ key: 'log', label: 'Log' }] : []),
  ];
}

export function uniqueSteps(findings) {
  return [...new Set((findings ?? []).map((finding) => finding?.action).filter(Boolean))];
}

// A DOM id for a row button (a uid may contain spaces or slashes).
export function rowDomId(uid) {
  return `logger-row-${String(uid).replace(/[^A-Za-z0-9_-]/g, '_')}`;
}
