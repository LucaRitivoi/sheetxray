'use strict';
// Show a cached cell value the way a person would read it (dates as dates, percentages as %).
// This is for display only. sheetxray never recalculates anything.

function serialToDate(n, date1904) {
  if (date1904) return new Date(Date.UTC(1904, 0, 1) + n * 86400000);
  if (n >= 61) return new Date(Date.UTC(1899, 11, 30) + n * 86400000);
  return new Date(Date.UTC(1899, 11, 31) + n * 86400000); // Excel's phantom 1900-02-29 shifts early dates
}

function trimNumber(v) {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e15 || a < 1e-6) return v.toExponential(6).replace(/\.?0+e/, 'e');
  return String(Number(v.toPrecision(12)));
}

function formatValue(cell, wb) {
  if (!cell) return '';
  switch (cell.k) {
    case 'z': return '';
    case 'b': return cell.v ? 'TRUE' : 'FALSE';
    case 'e': case 't': return String(cell.v);
    case 'n': {
      const kind = wb.styles[cell.s];
      if (kind === 'date' && cell.v >= 0 && cell.v < 2958466) {
        if (cell.v === 60) return '1900-02-29';
        const d = serialToDate(cell.v, wb.date1904);
        const iso = d.toISOString();
        return Number.isInteger(cell.v) ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
      }
      if (kind === 'percent') return trimNumber(Math.round(cell.v * 1e6) / 1e4) + '%';
      return trimNumber(cell.v);
    }
    default: return String(cell.v);
  }
}

module.exports = { formatValue, serialToDate, trimNumber };
