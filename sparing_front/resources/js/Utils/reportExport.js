// The files of the Laporan page, loaded when one is asked for: the report as a PDF,
// and an Excel file with every day, every hour (the columns of Lampiran IV, Permen
// LHK P.93/2018), every silence and every episode.
import * as XLSX from 'xlsx';
import { amountText, asRule, countText, hasLimit, momentText, percentText } from './analytics.js';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import { columnLabel, columnUnit, limitText, valueText, zoneName } from './history.js';
import { dateCell } from './historyExport.js';
import { BREACH, MUTED, WIDTH, startPdf } from './pdfDocument.js';
import {
  METHOD, amountRows, buildReport, coverageText, dayRows, episodeRow, factTexts, gapRow, headline, hourRows, longestFirst, metPercent,
  metText, reportPeriod, runningUntil, shortGapsText, wholeMonth,
} from './report.js';

const PDF_EPISODES = 20;   // a month near the limit can hold hundreds
const named = (field) => `${columnLabel(field)}${columnUnit(field) ? ` (${columnUnit(field)})` : ''}`;
const limitWords = (figure) => limitText(asRule(figure)).replace(/^batas /, '') || 'belum diatur';
const VERDICT_WORDS = { met: 'memenuhi', outside: 'di luar', data: 'tanpa baku mutu', partial: 'tidak dinilai', none: 'tidak ada data', running: 'belum selesai' };
const round = (value, digits = 2) => (value == null ? null : Number(value.toFixed(digits)));

export const fileName = ({ report, dates }, extension) => (
  `sparing-laporan-${report.site.uid}-${wholeMonth(dates) || `${dates.from}_${dates.to}`}.${extension}`);

// ── Excel ───────────────────────────────────────────────────────────

export function sheets({ report, dates }) {
  const built = buildReport(report, dates);
  const { quality, days, loadFields, flow } = built;
  const zone = report.site.timezone;
  const offset = timezoneOffsetMs(parseUTC(report.date_from).getTime(), zone);
  const moment = (ts) => (ts ? dateCell(ts, offset, 'dd/mm/yyyy hh:mm') : null);
  const fields = quality.map((item) => item.field);
  const minutes = (from, to) => (from && to ? Math.round((parseUTC(to) - parseUTC(from)) / 60000) : null);
  return [
    ['Rekap', [
      ['Parameter', 'Satuan', 'Baku mutu', 'Hari memenuhi', 'Hari dinilai', 'Pemenuhan (%)', 'Rata-rata', 'Terendah', 'Tertinggi',
        'Bacaan di luar baku mutu', 'Jumlah bacaan', 'Diragukan (tidak dihitung)'],
      ...quality.map(({ field, figure, met, judged }) => [
        columnLabel(field), columnUnit(field), limitWords(figure), judged ? met : null, judged, judged ? round(met / judged * 100, 1) : null,
        round(figure.avg), figure.min?.value ?? null, figure.max?.value ?? null, hasLimit(figure) ? figure.breach : null, figure.count, figure.doubtful,
      ]),
      ...(flow ? [[], ['Debit dan beban', 'Satuan', 'Tercatat', 'Rata-rata per hari'], ['Debit', 'm³', round(flow.total), round(flow.perDay)],
        ...built.loads.map((load) => [`Beban ${load.label}`, 'kg', round(load.total), round(load.perDay)])] : []),
    ], [18, 9, 12]],
    ['Per hari', [
      ['Tanggal', ...fields.flatMap((field) => [`Rata-rata ${named(field)}`, `Penilaian ${columnLabel(field)}`]),
        ...(flow ? ['Debit (m³)', ...loadFields.map((field) => `Beban ${columnLabel(field)} (kg)`)] : []), 'Jam terisi'],
      ...days.map((day) => [
        dateCell(`${day.date}T00:00:00Z`, 0, 'dd/mm/yyyy'),
        ...fields.flatMap((field) => [round(day.values[field].avg), VERDICT_WORDS[day.values[field].verdict] ?? '']),
        ...(flow ? [round(day.volume), ...loadFields.map((field) => round(day.loads[field]))] : []), day.filled,
      ]),
    ], [12]],
    ['Per jam', [
      [`Mulai jam (${zoneName(zone)})`, ...fields.map(named), ...(flow ? ['Debit (m³/hari)', ...loadFields.map((field) => `Beban ${columnLabel(field)} (kg/hari)`)] : [])],
      ...hourRows(report, fields, loadFields).map((hour) => [
        moment(hour.ts), ...hour.values.map((value) => round(value)), ...(flow ? [round(hour.flow), ...hour.loads.map((value) => round(value))] : []),
      ]),
    ], [18]],
    ['Data tidak ada', [
      ['Bacaan terakhir', 'Bacaan berikutnya', 'Lama (menit)', 'Bacaan hilang di periode ini', 'Penyebab', 'Keterangan'],
      ...report.gaps.map((gap) => [moment(gap.from), moment(gap.to), minutes(gap.from, gap.to), gap.missing, gap.cause ?? 'Tidak tercatat', gap.note ?? '']),
      ...(report.short_gaps.count ? [[null, null, null, report.short_gaps.missing, `${report.short_gaps.count} jeda di bawah 1 jam`, '']] : []),
    ], [18, 18, 14, 16, 50, 50]],
    ['Di luar baku mutu', [
      ['Parameter', 'Mulai', 'Selesai', 'Lama (menit)', 'Jumlah bacaan', 'Nilai terjauh', 'Batas'],
      ...report.episodes.map((row) => [columnLabel(row.field), moment(row.from), moment(row.to), minutes(row.from, row.to), row.count, row.peak, row.limit]),
    ], [12, 18, 18]],
    ['Keterangan', [
      ['Lokasi', report.site.name], ['Perusahaan', report.site.company_name ?? ''], ['UID', report.site.uid],
      ['Periode', reportPeriod(dates)], ['Zona waktu', zoneName(zone)], ['Data masuk (%)', report.delivery.pct],
      ['Bacaan diterima', report.received], ['Bacaan hilang', report.delivery.missing],
      ['Cara menilai', METHOD.replace('Cara menilai: ', '')],
      ['Beban pencemaran', 'Rata-rata kadar per jam (mg/L) dikali debit jam itu; jam tanpa data tidak diperkirakan.'],
      ['Dibuat', moment(report.generated_at)],
    ], [18, 70]],
  ];
}

export function buildWorkbook(options) {
  const book = XLSX.utils.book_new();
  for (const [name, rows, widths] of sheets(options)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = rows[0].map((_, i) => ({ wch: widths[i] ?? 16 }));
    XLSX.utils.book_append_sheet(book, sheet, name);
  }
  return book;
}
export const saveExcel = (options) => XLSX.writeFile(buildWorkbook(options), fileName(options, 'xlsx'));

// ── PDF ─────────────────────────────────────────────────────────────

export function buildPdf({ report, dates }) {
  const built = buildReport(report, dates);
  const { quality, days, loadFields, flow } = built;
  const { site } = report;
  const { write, title, table, finish } = startPdf();
  const outcome = headline(built);
  const running = runningUntil(report, dates);

  write('Laporan pemantauan air limbah', { size: 16, bold: true, gap: 3 });
  write([site.name, site.company_name].filter(Boolean).join(', '), { size: 11, bold: true });
  write(`${reportPeriod(dates)}, jam ${zoneName(site.timezone)}.${running ? ` Masih berjalan, angka sampai ${running}.` : ''}`, { gap: 4 });
  write(outcome.text, { size: 11, bold: true, color: outcome.tone === 'outside' ? BREACH : undefined });
  if (coverageText(built)) write(coverageText(built), { bold: true, color: BREACH });
  for (const fact of factTexts(report, built)) write(fact, { color: MUTED, gap: 0.5 });
  write(METHOD, { color: MUTED, gap: 6 });

  if (quality.length) {
    title('Pemenuhan baku mutu');
    table(['Parameter', 'Baku mutu', 'Hari memenuhi', 'Pemenuhan', 'Rata-rata', 'Terendah', 'Tertinggi', 'Bacaan di luar'], quality.map((item) => [
      named(item.field), limitWords(item.figure), { text: metText(item).replace(' hari', ''), color: item.outside ? BREACH : undefined },
      { text: metPercent(item) || '-', color: item.outside ? BREACH : undefined }, valueText(item.figure.avg), valueText(item.figure.min?.value),
      valueText(item.figure.max?.value), hasLimit(item.figure) ? `${countText(item.figure.breach)} (${percentText(item.figure.breach, item.figure.count)})` : '-',
    ]), [28, 21, 24, 21, 19, 19, 19, 29]);
  }
  if (flow) {
    title('Debit dan beban pencemaran');
    table(['', 'Tercatat', 'Per hari'], amountRows(built).map((row) => [row.label, row.value, row.note.replace(/^rata-rata | per hari$/g, '')]), [60, 60, 60]);
  }

  title('Rata-rata per hari');
  const columns = [...quality.map((item) => columnLabel(item.field)), ...(flow ? ['Debit (m³)', ...loadFields.map((field) => `${columnLabel(field)} (kg)`)] : [])];
  const each = (WIDTH - 34 - 16) / Math.max(1, columns.length);
  table(['Hari', ...columns, 'Jam terisi'], dayRows(days).map((day) => {
    if (day.empty) return [day.label, ...columns.map((_, i) => ({ text: i ? '' : 'Tidak ada data', color: MUTED })), { text: '0/24', color: MUTED }];
    const color = day.judged ? undefined : MUTED;
    return [
      day.label,
      ...quality.map(({ field }) => ({ text: valueText(day.values[field].avg), color: day.values[field].verdict === 'outside' ? BREACH : color })),
      ...(flow ? [day.volume, ...loadFields.map((field) => day.loads[field])].map((value) => ({ text: value == null ? '—' : amountText(value), color })) : []),
      { text: `${day.filled}/24`, color },
    ];
  }), [34, ...columns.map(() => each), 16]);
  if (days.some((day) => !day.judged)) write('Angka abu-abu: hari yang tidak dinilai.', { size: 8.5, color: MUTED, gap: 5 });

  if (report.gaps.length || report.short_gaps.count) {
    title('Data yang tidak ada');
    if (report.gaps.length) {
      table(['Dari', 'Sampai', 'Lama', 'Hilang', 'Penyebab dan keterangan'], report.gaps.map((gap) => {
        const row = gapRow(gap, report);
        return [row.from, row.to, row.lasted, row.missing, [row.cause, row.note].filter(Boolean).join('. ')];
      }), [25, 25, 30, 28, 72], { left: [1, 2, 3, 4] });
    }
    if (report.short_gaps.count) write(`${report.gaps.length ? 'Selain itu ada ' : ''}${shortGapsText(report.short_gaps)}`, { gap: 5 });
  }

  if (report.episodes.length) {
    const rows = longestFirst(report.episodes.map((episode) => episodeRow(episode, report)));
    title('Kejadian di luar baku mutu');
    table(['Parameter', 'Mulai', 'Lama', 'Jumlah', 'Nilai terjauh', 'Batas'], rows.slice(0, PDF_EPISODES)
      .map((row) => [row.label, row.from, row.lasted, row.count, row.peak, row.limit]), [26, 28, 36, 26, 36, 28], { left: [1, 2, 3, 4, 5] });
    if (rows.length > PDF_EPISODES) write(`Ini ${PDF_EPISODES} kejadian terlama dari ${countText(rows.length)}; selengkapnya ada di file Excel.`, { color: MUTED });
  }
  return finish(`Dibuat ${momentText(report.generated_at, site.timezone)} ${zoneName(site.timezone)}`);
}
export const savePdf = (options) => buildPdf(options).save(fileName(options, 'pdf'));
