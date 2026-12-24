// An A4 page to write on from top to bottom: text, tables and page numbers. Used by
// the PDF files of Analisis and Laporan.
import { jsPDF } from 'jspdf';

const [LEFT, RIGHT, TOP, END] = [15, 195, 20, 282];
const INK = [16, 39, 45];
export const MUTED = [90, 115, 120];
export const BREACH = [180, 83, 46];
export const WIDTH = RIGHT - LEFT;

/** The built-in PDF fonts know Latin-1 and a few signs only: NH₃-N would come out garbled. */
const plain = (text) => String(text ?? '').replace(/[₀-₉]/g, (digit) => String(digit.charCodeAt(0) - 0x2080)).replaceAll('µ', 'u');

export function startPdf() {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = TOP;
  const room = (needed) => { if (y > END - needed) { pdf.addPage(); y = TOP; return true; } return false; };

  function write(text, { size = 9.5, bold = false, color = INK, gap = 1.5 } = {}) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color);
    for (const line of pdf.splitTextToSize(plain(text), WIDTH)) {
      if (room(0)) pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color);
      pdf.text(line, LEFT, y);
      y += size * 0.45;
    }
    y += gap;
  }

  /** The first column and those in `left` read from the left, the rest line up at the
   *  right. A cell is a text or {text, color}; a long one wraps within its column. */
  function table(head, rows, widths, { left = [] } = {}) {
    const line = (cells, bold) => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(8.5);
      const texts = cells.map((cell, i) => pdf.splitTextToSize(plain(cell?.text ?? cell), widths[i] - 1.5));
      const height = 6 + (Math.max(...texts.map((lines) => lines.length)) - 1) * 3.6;
      if (y > TOP && room(height - 6) && !bold) { line(head, true); pdf.setFont('helvetica', 'normal').setFontSize(8.5); }
      let x = LEFT;
      cells.forEach((cell, i) => {
        pdf.setTextColor(...(cell?.color ?? INK));
        const fromLeft = i === 0 || left.includes(i);
        texts[i].forEach((text, at) => pdf.text(text, fromLeft ? x : x + widths[i], y + at * 3.6, fromLeft ? {} : { align: 'right' }));
        x += widths[i];
      });
      pdf.setDrawColor(220, 230, 230).line(LEFT, y + height - 4.2, RIGHT, y + height - 4.2);
      y += height;
    };
    room(12);
    line(head, true);
    for (const row of rows) line(row, false);
    y += 4;
  }

  /** `foot` at the left of every page, its number at the right. */
  function finish(foot) {
    const pages = pdf.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
      pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(8).setTextColor(...MUTED);
      pdf.text(plain(foot), LEFT, 291);
      pdf.text(`Halaman ${page} dari ${pages}`, RIGHT, 291, { align: 'right' });
    }
    return pdf;
  }
  /** A heading, never left alone at the foot of a page. */
  const title = (text) => { room(26); write(text, { size: 12, bold: true, gap: 3 }); };
  return { write, title, table, finish, space: (height) => { y += height; } };
}
