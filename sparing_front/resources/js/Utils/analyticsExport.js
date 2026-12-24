// The files of the Analisis page, loaded when one is asked for: an Excel file with
// the figures of every parameter per day and per hour, and a PDF summary.
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  asRule, changeText, countText, hasLimit, momentText, percentText, periodCells, receivedText, verdictText,
} from './analytics.js';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { columnLabel, columnUnit, limitText, periodText, valueText, zoneName } from './history.js';
import { dateCell } from './historyExport.js';

const heading = (words, field) => `${words} ${columnLabel(field)}${columnUnit(field) ? ` (${columnUnit(field)})` : ''}`;
const limitWords = (figure) => limitText(asRule(figure)).replace(/^batas /, '') || 'tidak ada';

export function summaryRows({ analysis, fields, timeZone }) {
  const offset = timezoneOffsetMs(Date.parse(analysis.date_from), timeZone);
  const zone = zoneName(timeZone);
  return [
    ['Parameter', 'Satuan', 'Baku mutu', 'Rata-rata', 'Nilai tengah', 'Terendah', `Waktu terendah (${zone})`, 'Tertinggi',
      `Waktu tertinggi (${zone})`, '5% bacaan di bawah', '5% bacaan di atas', 'Jumlah bacaan', 'Di luar baku mutu', 'Diragukan (tidak dihitung)', 'Rata-rata periode sebelumnya'],
    ...fields.map((field) => {
      const figure = analysis.fields[field];
      return [
        columnLabel(field), columnUnit(field), limitWords(figure), figure.avg, figure.median ?? null,
        figure.min?.value ?? null, figure.min ? dateCell(figure.min.ts, offset, 'dd/mm/yyyy hh:mm') : null,
        figure.max?.value ?? null, figure.max ? dateCell(figure.max.ts, offset, 'dd/mm/yyyy hh:mm') : null,
        figure.p5 ?? null, figure.p95 ?? null, figure.count, hasLimit(figure) ? figure.breach : null, figure.doubtful, figure.before?.avg ?? null,
      ];
    }),
  ];
}

/** Every parameter per 'day' or 'hour'; steps without any data stay as empty rows. */
export function stepRows({ analysis, fields, dates, timeZone }, step) {
  const offset = timezoneOffsetMs(Date.parse(analysis.date_from), timeZone);
  const cells = Object.fromEntries(fields.map((field) => [field, periodCells(analysis, field, { dates, timeZone, step })]));
  const volume = fields.includes('debit');
  const steps = cells[fields[0]] ?? [];
  return [
    [step === 'day' ? 'Tanggal' : `Mulai jam (${zoneName(timeZone)})`,
      ...fields.flatMap((field) => [heading('Rata-rata', field), heading('Terendah', field), heading('Tertinggi', field),
        ...(hasLimit(analysis.fields[field]) ? [`${columnLabel(field)} di luar baku mutu`] : [])]),
      ...(volume ? ['Volume (m³)'] : []), 'Bacaan diterima', 'Bacaan seharusnya'],
    ...steps.flatMap((cell, i) => (cell.future ? [] : [[
      dateCell(new Date(cell.key).toISOString(), offset, step === 'day' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm'),
      ...fields.flatMap((field) => {
        const { avg, min, max, count, breach } = cells[field][i];
        return [avg === null ? null : Number(avg.toFixed(3)), min, max, ...(hasLimit(analysis.fields[field]) ? [count ? breach : null] : [])];
      }),
      ...(volume ? [cells.debit[i].volume === null ? null : Number(cells.debit[i].volume.toFixed(3))] : []),
      cell.received, Math.round(cell.expected),
    ]])),
  ];
}

export function infoRows({ analysis, site, dates, timeZone, now = Date.now() }) {
  return [
    ['Lokasi', site.name], ['Perusahaan', site.company_name ?? ''], ['UID', site.uid],
    ['Periode', periodText(dates)], ['Zona waktu', zoneName(timeZone)],
    ['Bacaan diterima', analysis.received], ['Bacaan seharusnya', analysis.expected],
    ['Tidak ikut dihitung', 'Nilai yang diragukan, kalibrasi, dan alat berhenti'],
    ['Diunduh', dateCell(new Date(now).toISOString(), timezoneOffsetMs(now, timeZone), 'dd/mm/yyyy hh:mm')],
  ];
}

export const fileName = ({ site, dates }, extension) => (
  `sparing-analisis-${site.uid}-${dates.from === dates.to ? dates.from : `${dates.from}_${dates.to}`}.${extension}`);

export function buildWorkbook(options) {
  const book = XLSX.utils.book_new();
  const add = (name, rows, widths) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = rows[0].map((_, i) => ({ wch: widths[i] ?? 16 }));
    XLSX.utils.book_append_sheet(book, sheet, name);
  };
  add('Ringkasan', summaryRows(options), [14, 10]);
  add('Per hari', stepRows(options, 'day'), [14]);
  add('Per jam', stepRows(options, 'hour'), [20]);
  add('Keterangan', infoRows(options), [22, 48]);
  return book;
}
export const saveExcel = (options) => XLSX.writeFile(buildWorkbook(options), fileName(options, 'xlsx'));

// ── PDF ─────────────────────────────────────────────────────────────

/** The built-in PDF fonts know Latin-1 and a few signs only: NH₃-N would come out garbled. */
const plain = (text) => String(text ?? '').replace(/[₀-₉]/g, (digit) => String(digit.charCodeAt(0) - 0x2080)).replaceAll('µ', 'u');

export function buildPdf(options) {
  const { analysis, fields, site, dates, period, timeZone, now = Date.now() } = options;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const [LEFT, RIGHT, END] = [15, 195, 282];
  let y = 20;
  const write = (text, { size = 9.5, bold = false, color = [16, 39, 45], gap = 1.5 } = {}) => {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color);
    for (const line of pdf.splitTextToSize(plain(text), RIGHT - LEFT)) {
      if (y > END) { pdf.addPage(); y = 20; }
      pdf.text(line, LEFT, y);
      y += size * 0.45;
    }
    y += gap;
  };
  const table = (head, rows, widths) => {
    const line = (cells, bold) => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(8.5).setTextColor(16, 39, 45);
      let x = LEFT;
      cells.forEach((cell, i) => {
        const text = plain(cell);
        if (i === 0) pdf.text(text, x, y);
        else pdf.text(text, x + widths[i], y, { align: 'right' });
        x += widths[i];
      });
      pdf.setDrawColor(220, 230, 230).line(LEFT, y + 1.8, RIGHT, y + 1.8);
      y += 6;
    };
    if (y > END - 12) { pdf.addPage(); y = 20; }
    line(head, true);
    for (const row of rows) {
      if (y > END) { pdf.addPage(); y = 20; line(head, true); }
      line(row, false);
    }
    y += 4;
  };

  write('Analisis kualitas air limbah', { size: 16, bold: true, gap: 3 });
  write([site.name, site.company_name].filter(Boolean).join(', '), { size: 11, bold: true });
  write(`${periodText(dates)}, jam ${zoneName(timeZone)}`);
  write(`${receivedText(analysis)} Nilai yang diragukan, kalibrasi, dan alat berhenti tidak ikut dihitung.`, { color: [90, 115, 120], gap: 5 });

  write('Ringkasan', { size: 12, bold: true, gap: 3 });
  table(['Parameter', 'Baku mutu', 'Rata-rata', 'Nilai tengah', 'Terendah', 'Tertinggi', 'Di luar baku mutu'], fields.map((field) => {
    const figure = analysis.fields[field];
    const unit = columnUnit(field);
    return [`${columnLabel(field)}${unit ? ` (${unit})` : ''}`, limitWords(figure), valueText(figure.avg), valueText(figure.median),
      valueText(figure.min?.value), valueText(figure.max?.value),
      hasLimit(figure) && figure.count ? `${countText(figure.breach)} (${percentText(figure.breach, figure.count)})` : '-'];
  }), [32, 24, 23, 25, 23, 23, 30]);

  for (const field of fields) {
    const figure = analysis.fields[field];
    if (!figure.count) continue;
    const days = periodCells(analysis, field, { dates, timeZone, step: 'day' });
    write([
      `${columnLabel(field)}: ${verdictText(figure, field, days)}`,
      `Tertinggi ${valueText(figure.max.value)} pada ${momentText(figure.max.ts, timeZone)}.`,
      figure.volume_m3 != null ? `Total volume ${valueText(figure.volume_m3)} m³.` : '',
      changeText(figure, field, dates, period) && `${changeText(figure, field, dates, period)}.`,
    ].filter(Boolean).join(' '));
  }
  y += 4;

  write('Rata-rata per hari', { size: 12, bold: true, gap: 3 });
  const columns = fields.slice(0, 7);
  const cells = Object.fromEntries(columns.map((field) => [field, periodCells(analysis, field, { dates, timeZone, step: 'day' })]));
  const each = (RIGHT - LEFT - 34 - 24) / Math.max(1, columns.length);
  table(['Hari', ...columns.map(columnLabel), 'Data masuk'], (cells[columns[0]] ?? []).flatMap((day, i) => (day.future ? [] : [[
    day.label, ...columns.map((field) => valueText(cells[field][i].avg)), percentText(day.received, day.expected),
  ]])), [34, ...columns.map(() => each), 24]);

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(8).setTextColor(90, 115, 120);
    pdf.text(`Dibuat ${momentText(new Date(now).toISOString(), timeZone)} ${zoneName(timeZone)}`, LEFT, 291);
    pdf.text(`Halaman ${page} dari ${pages}`, RIGHT, 291, { align: 'right' });
  }
  return pdf;
}
export const savePdf = (options) => buildPdf(options).save(fileName(options, 'pdf'));
