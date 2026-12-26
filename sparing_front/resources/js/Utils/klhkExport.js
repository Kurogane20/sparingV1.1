// The Excel file of the KLHK tab: every package, one row each.
import * as XLSX from 'xlsx';
import { timezoneOffsetMs } from './dashboardTimeseries.js';
import { parseUTC } from './helpers.js';
import { zoneName } from './history.js';
import { dateCell } from './historyExport.js';
import { KINDS, kindOf, reasonText } from './klhk.js';

export function packageRows(items, timeZone) {
  const offset = timezoneOffsetMs(Date.now(), timeZone);
  const moment = (ts) => (ts ? dateCell(ts, offset, 'dd/mm/yyyy hh:mm') : null);
  const zone = zoneName(timeZone);
  return [
    [`Bacaan pertama (${zone})`, `Bacaan terakhir (${zone})`, 'Jumlah bacaan', 'Hasil', `Diterima KLHK (${zone})`, 'Terlambat (menit)', 'Sebab'],
    ...[...(items ?? [])].reverse().map((item) => [
      moment(item.from), moment(item.to), item.readings, KINDS[kindOf(item)].label, moment(item.sent_at),
      item.late ? Math.round((parseUTC(item.sent_at) - parseUTC(item.to)) / 60000) : null,
      reasonText(item.reason) || null,
    ]),
  ];
}

export function downloadPackages({ items, site, timeZone }) {
  const sheet = XLSX.utils.aoa_to_sheet(packageRows(items, timeZone));
  sheet['!cols'] = [22, 22, 14, 14, 22, 18, 34].map((wch) => ({ wch }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Kiriman KLHK');
  XLSX.writeFile(book, `sparing-klhk-${site}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
