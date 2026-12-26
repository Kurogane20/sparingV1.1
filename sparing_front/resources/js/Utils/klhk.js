// The packages one logger sent to KLHK (GET /logger/klhk) in words and drawings.
// A package is about 30 readings, one hour; the logger sends it itself.
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import { compactRange, dayLabel, localTimeText } from './loggerDiagnosis.js';

export const KLHK_DAYS = 30;
const DAY_MS = 86400000;
const ms = (ts) => parseUTC(ts).getTime();

// How a package ended up. Everything but `onTime` is listed below the drawing.
export const KINDS = {
  onTime: { label: 'tepat waktu', fill: 'bg-[#6DB1A7]' },
  late: { label: 'menyusul', fill: 'bg-[#D9A441]' },
  waiting: { label: 'menunggu', fill: 'bg-[#7C949B]' },
  lost: { label: 'tidak sampai', fill: 'bg-breach' },
};

export function kindOf(item) {
  if (item.state === 'sent') return item.late ? 'late' : 'onTime';
  return item.state === 'waiting' ? 'waiting' : 'lost';
}

const REASONS = {
  no_internet: 'internet di lokasi putus',
  timeout: 'server KLHK tidak menjawab',
  connection: 'sambungan ke server KLHK gagal',
  server_error: 'server KLHK sedang gangguan',
  refused: 'ditolak server KLHK',
  no_key: 'kunci dari KLHK belum didapat',
  queue_full: 'antrean di logger penuh',
  uid_changed: 'uid lokasi diganti',
  klhk_off: 'kiriman ke KLHK dimatikan',
};
export const reasonText = (reason) => REASONS[reason] ?? '';

export function countKinds(items) {
  const counts = { onTime: 0, late: 0, waiting: 0, lost: 0, total: 0 };
  for (const item of items ?? []) {
    counts[kindOf(item)] += 1;
    counts.total += 1;
  }
  return counts;
}

// "sejak 24 Des" while the history is younger than the days shown.
export function periodWords(since, { days = KLHK_DAYS, timeZone = 'Asia/Jakarta', now = Date.now() } = {}) {
  if (!since || ms(since) <= now - days * DAY_MS) return `dalam ${days} hari terakhir`;
  return `sejak ${localTimeText(since, { timeZone, now }).split(' ').slice(0, 2).join(' ')}`;
}

export function headlineText(counts, period) {
  const received = counts.onTime + counts.late;
  const rest = [
    counts.waiting ? `${counts.waiting} masih menunggu di logger` : '',
    counts.lost ? `${counts.lost} tidak sampai` : '',
  ].filter(Boolean).join(', ');
  if (!rest) return `Semua ${counts.total} paket ${period} sudah diterima KLHK.`;
  return `${received} dari ${counts.total} paket ${period} diterima KLHK, ${rest}.`;
}

// One line per local day, today first: the stretches with readings, by how their
// package ended up. Days before the first package ever told are `before`: the
// logger did not keep this history yet, which is not the same as not sending.
export function dayLines(items, { days = KLHK_DAYS, timeZone = 'Asia/Jakarta', now = Date.now(), since = null } = {}) {
  const offset = timezoneOffsetMs(now, timeZone);
  const today = Math.floor((now + offset) / DAY_MS) * DAY_MS - offset;
  const firstTold = since ? ms(since) : now;
  const lines = [];
  for (let back = 0; back < days; back += 1) {
    const start = today - back * DAY_MS;
    const end = start + DAY_MS;
    const date = new Date(start + offset).toISOString().slice(0, 10);
    const segments = [];
    const touched = new Set();
    for (const item of items ?? []) {
      for (const [from, to] of item.parts) {
        const a = Math.max(ms(from), start);
        const b = Math.min(ms(to), end);
        if (a >= end || b < start) continue;
        touched.add(item);
        // A lone reading is still something to see.
        const width = Math.max(0.5, ((b - a) / DAY_MS) * 100);
        segments.push({
          key: `${from}|${date}`,
          kind: kindOf(item),
          left: Math.min(((a - start) / DAY_MS) * 100, 100 - width),
          width,
          text: `${compactRange(from, to, { timeZone, now })}: ${KINDS[kindOf(item)].label}`,
        });
      }
    }
    const counts = countKinds([...touched]);
    const label = dayLabel(date);
    const before = end <= firstTold;
    const parts = Object.keys(KINDS).filter((kind) => counts[kind]).map((kind) => `${counts[kind]} ${KINDS[kind].label}`);
    lines.push({
      date, label, before, segments,
      text: `${label}: ${before ? 'belum tercatat' : parts.length ? `paket ${parts.join(', ')}` : 'tidak ada kiriman tercatat'}`,
    });
  }
  return lines;
}

// What did not go as planned, newest first. An outage gives one package per hour:
// neighbours with the same fate are one entry.
export function troubleGroups(items, { timeZone = 'Asia/Jakarta', now = Date.now() } = {}) {
  const groups = [];
  let open = null;
  for (const item of items ?? []) {   // newest first, as the server sends them
    const kind = kindOf(item);
    if (kind === 'onTime') {
      open = null;
      continue;
    }
    if (open && open.state === item.state && open.reason === item.reason) {
      open.from = item.from;
      open.count += 1;
      if (item.sent_at && ms(item.sent_at) > ms(open.sentAt)) open.sentAt = item.sent_at;
      open.info ||= item.info || '';
    } else {
      open = {
        key: item.from, kind, state: item.state, reason: item.reason, from: item.from, to: item.to,
        count: 1, sentAt: item.sent_at, info: item.info || '',
      };
      groups.push(open);
    }
  }
  return groups.map((group) => ({
    key: group.key,
    kind: group.kind,
    range: compactRange(group.from, group.to, { timeZone, now }),
    count: `${group.count} paket`,
    title: TITLES[group.state] ?? 'Tidak diketahui',
    text: [
      endText(group, { timeZone, now }),
      // "Ditolak KLHK" already says why.
      group.state !== 'rejected' && reasonText(group.reason) ? `Sebab: ${reasonText(group.reason)}.` : '',
    ].filter(Boolean).join(' '),
    info: group.info,
  }));
}

const TITLES = { sent: 'Menyusul', waiting: 'Menunggu di logger', rejected: 'Ditolak KLHK', dropped: 'Tidak terkirim' };

function endText(group, opts) {
  if (group.state === 'sent') return `Diterima ${group.count > 1 ? 'semua pada ' : ''}${localTimeText(group.sentAt, opts)}.`;
  if (group.state === 'waiting') return 'Dicoba lagi otomatis oleh logger.';
  if (group.state === 'rejected') return 'Logger berhenti mencoba; datanya disimpan di logger.';
  return 'Dibuang dari antrean logger sebelum diterima.';
}

// Why there is nothing (more) to show; '' when the history speaks for itself.
export function noteText({ enabled, items }) {
  if (enabled === false) return 'Kiriman ke KLHK sedang dimatikan di logger ini.';
  if (items?.length) return '';
  if (enabled === true) return 'Belum ada kiriman tercatat. Logger mengirim ke KLHK sekali tiap jam.';
  return 'Logger ini belum mencatat riwayat kiriman KLHK. Riwayat mulai terisi setelah program di logger diperbarui.';
}
