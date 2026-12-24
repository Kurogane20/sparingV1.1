import assert from 'node:assert/strict';
import test from 'node:test';
import {
  limitLines, limitVerdict, nameLines, pendingNote, pendingSpan, periodFacts, timeTickLabel, trendTooltip,
} from '../resources/js/Utils/trendChart.js';

const PH = { danger_min: 6, warning_min: 6.5, warning_max: 8.5, danger_max: 9 };
const at = (clock) => `2026-12-24T${clock}:00Z`; // WIB is 7 hours ahead
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const one = (value) => ({ low: value, high: value });

function snapshot({ points = [], events = [], statistics = {}, meta = {}, thresholds = { ph: PH } } = {}) {
  return {
    meta: { timezone: 'Asia/Jakarta', date_from: at('00:00'), date_to: at('03:00'), generated_at: at('03:00'), resolution_seconds: 120, ...meta },
    series: { ph: { points } }, statistics, thresholds, events,
  };
}
const box = (snap, clock = '02:00', options) => text(trendTooltip(snap, 'ph', Date.parse(at(clock)), options));

test('the verdict judges the reading itself, limit values included', () => {
  assert.deepEqual(limitVerdict(one(7.87), PH), { tone: 'ok', text: 'Dalam baku mutu (6–9)' });
  assert.equal(limitVerdict(one(9), PH).tone, 'near');
  assert.deepEqual(limitVerdict(one(8.7), PH), { tone: 'near', text: 'Mendekati baku mutu (6–9)' });
  assert.deepEqual(limitVerdict(one(6.2), PH), { tone: 'near', text: 'Mendekati baku mutu (6–9)' });
  assert.deepEqual(limitVerdict(one(9.1), PH), { tone: 'breach', text: 'Melewati baku mutu (maks. 9)' });
  assert.deepEqual(limitVerdict(one(5.9), PH), { tone: 'breach', text: 'Di bawah baku mutu (min. 6)' });
  assert.deepEqual(limitVerdict(one(120), { danger_max: 200 }), { tone: 'ok', text: 'Dalam baku mutu (maks. 200)' });
  assert.equal(limitVerdict(one(3), { warning_max: 2 }), null, 'without a limit there is nothing to judge');
  assert.equal(limitVerdict(one(null), PH), null);
});

test('an average inside the limit does not hide readings beyond it', () => {
  assert.deepEqual(limitVerdict({ low: 7, high: 9.4 }, PH), { tone: 'breach', text: 'Sebagian bacaan melewati baku mutu (maks. 9)' });
  assert.deepEqual(limitVerdict({ low: 5, high: 7 }, PH), { tone: 'breach', text: 'Sebagian bacaan di bawah baku mutu (min. 6)' });
  assert.deepEqual(limitVerdict({ low: 9.1, high: 9.4 }, PH), { tone: 'breach', text: 'Melewati baku mutu (maks. 9)' });
});

test('one reading: time, value and verdict, nothing the API does not know', () => {
  const single = snapshot({
    points: [{ ts: at('02:00'), value: 9.4, min: 9.4, max: 9.4, count: 1 }],
    // The latest status belongs to the latest reading, not to this one.
    statistics: { ph: { status: 'normal', status_label: 'Normal' } },
  });
  assert.equal(box(single), '24 Des 2026, 09:00 WIB 9,40 Melewati baku mutu (maks. 9)');
  assert.equal(trendTooltip(single, 'ph', NaN), '');
});

test('a point that stands for several readings says so', () => {
  const several = snapshot({ meta: { resolution_seconds: 900, timezone: 'Asia/Makassar' }, points: [{ ts: at('02:00'), value: 7.2, min: 7.1, max: 7.35, count: 7 }] });
  assert.equal(box(several), '24 Des 2026, 10:00–10:15 WITA 7,20 Rata-rata 7 bacaan (7,10–7,35) Dalam baku mutu (6–9)');
});

test('the box names what was going on, once, in words and escaped', () => {
  const events = [
    { ts: at('01:00'), end_ts: at('02:30'), type: 'still_value', field: 'ph', label: 'pH tidak berubah <b>' },
    { ts: at('02:01'), type: 'op_status', field: null, label: 'Kalibrasi' },
    { ts: at('02:01'), type: 'op_status', field: null, label: 'Kalibrasi' },
    { ts: at('02:00'), type: 'rapid_change', field: 'ph', label: 'Perubahan Cepat', context: { baseline: 7, current: 8.25 } },
    { ts: at('02:00'), type: 'threshold_danger', field: 'ph', label: 'Pelanggaran Ambang Bahaya pH' },
    { ts: at('02:00'), type: 'no_flow', field: 'debit', label: 'Tidak ada aliran' },
    { ts: at('02:02'), type: 'data_gap', field: null, label: 'Data kosong 10 menit' },
  ];
  const html = trendTooltip(snapshot({ events, points: [{ ts: at('02:00'), value: 7.87, min: 7.87, max: 7.87, count: 1 }] }), 'ph', Date.parse(at('02:00')));
  assert.match(html, /pH tidak berubah &lt;b&gt;/);
  assert.match(text(html), /\(6–9\) pH tidak berubah &lt;b&gt; Kalibrasi Perubahan Cepat: dari 7 menjadi 8,25$/);
});

test('waiting for the hourly round is told apart from a logger that stopped sending', () => {
  const stats = (extra = {}) => ({ ph: { current_ts: at('02:01'), ...extra }, tss: { current_ts: at('02:01') } });
  assert.equal(pendingNote(snapshot({ statistics: stats() })).text, 'Bacaan sesudah 09:01 menunggu kiriman logger berikutnya');
  const late = snapshot({ statistics: stats({ status_reason: 'stale_measurement' }), meta: { date_to: at('08:00'), generated_at: at('08:00') } });
  assert.equal(pendingSpan(late).late, true);
  assert.equal(pendingNote(late).text, 'Logger belum mengirim data sejak 09:01');
  const days = snapshot({ statistics: stats({ status_reason: 'stale_measurement' }), meta: { date_to: '2026-12-26T03:00:00Z', generated_at: '2026-12-26T03:00:00Z' } });
  assert.equal(pendingNote(days).text, 'Logger belum mengirim data sejak 24 Des 09:01');
  // Just arrived, a past period, and a period without readings have nothing pending.
  assert.equal(pendingSpan(snapshot({ statistics: { ph: { current_ts: at('02:58') } } })), null);
  assert.equal(pendingSpan(snapshot({ statistics: stats(), meta: { generated_at: '2026-12-30T00:00:00Z' } })), null);
  assert.equal(pendingSpan(snapshot()), null);
});

test('the period in three figures, with the moment only when it was one moment', () => {
  const points = [7.85, 7.87, 7.85, 7.89].map((value, i) => ({ ts: at(`01:0${2 * i}`), value, min: value, max: value, count: 1 }));
  const statistics = { ph: { min: 7.85, avg: 7.865, max: 7.89 } };
  assert.deepEqual(periodFacts(snapshot({ points, statistics }), 'ph'), [
    { label: 'Terendah', note: '', value: '7,85' }, { label: 'Rata-rata', note: '', value: '7,87' }, { label: 'Tertinggi', note: 'pukul 08:06', value: '7,89' },
  ]);
  const week = snapshot({ points, statistics, meta: { date_from: '2026-12-17T03:00:00Z' } });
  assert.equal(periodFacts(week, 'ph')[2].note, '24 Des 08:06');
  assert.deepEqual(periodFacts(snapshot(), 'ph'), []);
});

test('midnight on the time axis is a date, so a week does not read 00:00 seven times', () => {
  assert.equal(timeTickLabel(Date.parse('2026-12-23T17:00:00Z'), 'Asia/Jakarta'), '24 Des');
  assert.equal(timeTickLabel(Date.parse('2026-12-23T19:00:00Z'), 'Asia/Jakarta'), '02:00');
});

test('limits close together keep their names apart; a warning on the limit is not named twice', () => {
  const scale = { min: 0, max: 250 };
  const close = nameLines([{ y: 200, name: 'a' }, { y: 198, name: 'b' }], scale);
  assert.ok(close[1].label.offsetY - close[0].label.offsetY >= 11);
  const lines = limitLines({ thresholds: { tss: { warning_max: 200, danger_max: 200 } } }, 'tss', scale);
  assert.deepEqual(lines.map((line) => line.label.text), ['Baku mutu 200']);
  assert.deepEqual(limitLines({}, 'tss', scale), []);
});
