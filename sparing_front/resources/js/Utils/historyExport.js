// The Excel file of the Riwayat Data page: every row of the period, not just the
// page on screen, with the same columns and the same Keterangan as the table.
import * as XLSX from 'xlsx';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import {
  INTERVALS, columnLabel, columnUnit, kindTabs, limitText, periodText, rowNotes, zoneName,
} from './history.js';

export const EXPORT_LIMIT = 100000;
const PER_PAGE = 500; // the API's maximum
const DAY = 86400000;
const EXCEL_EPOCH = 25569; // 1970-01-01 as an Excel date

export class ExportTooLarge extends Error {
  constructor(total) {
    super(`more than ${EXPORT_LIMIT} rows`);
    this.total = total;
  }
}

/** All rows of `params`, oldest first. Fails as a whole: never a file with holes. */
export async function fetchAllRows(getData, params, { onProgress = () => {}, parallel = 4 } = {}) {
  const ask = (page) => getData({ ...params, order: 'asc', page, per_page: PER_PAGE });
  const first = await ask(1);
  const total = Number(first?.total ?? 0);
  if (total > EXPORT_LIMIT) throw new ExportTooLarge(total);
  const pages = [first?.items ?? []];
  const last = Math.ceil(total / PER_PAGE);
  let done = pages[0].length;
  let next = 2;
  let failed = false;
  onProgress(done, total);
  async function worker() {
    while (next <= last && !failed) {
      const page = next++;
      try {
        pages[page - 1] = (await ask(page))?.items ?? [];
      } catch (error) {
        failed = true; // the others stop too, and report nothing more
        throw error;
      }
      if (failed) return;
      done += pages[page - 1].length;
      onProgress(Math.min(done, total), total);
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker));
  // A late reading stored meanwhile shifts the pages: the row at the seam comes twice.
  const seen = new Set();
  return pages.flat().filter((row) => !seen.has(row.ts) && seen.add(row.ts));
}

/** A real Excel date on the site's clock, so the column sorts and charts. */
export const dateCell = (ts, offset, format) => ({
  t: 'n', v: (parseUTC(ts).getTime() + offset) / DAY + EXCEL_EPOCH, z: format,
});

export function dataSheetRows(rows, { interval, columns, rules, timeZone }) {
  const averaged = interval !== 'raw';
  const offset = timezoneOffsetMs(rows.length ? parseUTC(rows[0].ts).getTime() : Date.now(), timeZone);
  const zone = zoneName(timeZone);
  const heading = (field) => [
    averaged ? `Rata-rata ${columnLabel(field)}` : columnLabel(field), columnUnit(field) && `(${columnUnit(field)})`,
  ].filter(Boolean).join(' ');
  return [
    [interval === 'daily' ? 'Tanggal' : `Waktu (${zone})`, ...columns.map(heading), ...(averaged ? ['Jumlah bacaan'] : []), 'Keterangan'],
    ...rows.map((row) => [
      dateCell(row.ts, offset, interval === 'daily' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm:ss'),
      ...columns.map((field) => row[field] ?? null),
      ...(averaged ? [row.count ?? null] : []),
      rowNotes(row, rules, interval).map((note) => note.text).join('; '),
    ]),
  ];
}

/** What the file holds, for whoever opens it months later. */
export function infoSheetRows({ site, dates, interval, only, columns, rules, timeZone, rowCount, now = Date.now() }) {
  const offset = timezoneOffsetMs(now, timeZone);
  return [
    ['Lokasi', site.name],
    ['Perusahaan', site.company_name ?? ''],
    ['UID', site.uid],
    ['Periode', periodText(dates)],
    ['Zona waktu', zoneName(timeZone)],
    ['Isi', INTERVALS.find((item) => item.key === interval).label],
    ['Yang disertakan', kindTabs(interval).find((tab) => tab.key === only)?.label ?? ''],
    ['Jumlah baris', rowCount],
    ...columns.map((field) => {
      const limit = limitText(rules[field]).replace(/^batas /, '');
      return [`Baku mutu ${columnLabel(field)}`, limit ? `${limit} ${columnUnit(field)}`.trim() : 'tidak ada'];
    }),
    ['Diunduh', dateCell(new Date(now).toISOString(), offset, 'dd/mm/yyyy hh:mm')],
  ];
}

export function exportFileName({ site, dates, interval, only }) {
  return [
    'sparing', site.uid, dates.from === dates.to ? dates.from : `${dates.from}_${dates.to}`,
    { hourly: 'per-jam', daily: 'per-hari' }[interval], { breach: 'di-luar-baku-mutu', flagged: 'diragukan', status: 'status-alat' }[only],
  ].filter(Boolean).join('-') + '.xlsx';
}

export function buildWorkbook(rows, options) {
  const data = XLSX.utils.aoa_to_sheet(dataSheetRows(rows, options));
  data['!cols'] = [{ wch: 20 }, ...options.columns.map(() => ({ wch: 14 })), ...(options.interval === 'raw' ? [] : [{ wch: 14 }]), { wch: 40 }];
  data['!autofilter'] = { ref: data['!ref'] };
  const info = XLSX.utils.aoa_to_sheet(infoSheetRows({ ...options, rowCount: rows.length }));
  info['!cols'] = [{ wch: 20 }, { wch: 40 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, data, 'Riwayat Data');
  XLSX.utils.book_append_sheet(book, info, 'Keterangan');
  return book;
}

export const saveWorkbook = (rows, options) => XLSX.writeFile(buildWorkbook(rows, options), exportFileName(options));
