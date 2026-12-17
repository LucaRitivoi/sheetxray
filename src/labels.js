'use strict';
// Human names for cells: the text to the left in the same row ("Groceries") plus the header above in the
// same column ("Jan"). Conservative on purpose: when nothing is clearly a label, the caller shows the address.

const { addr, rangeText, lettersToCol } = require('./addr');

const GENERIC_HEADERS = new Set(['value', 'values', 'amount', 'total']);

function isLabelText(cell) {
  if (!cell || cell.g >= 0 || cell.k !== 't' || typeof cell.v !== 'string') return false;
  const t = cell.v.trim();
  if (!t || t.length > 80 || !/[A-Za-z\u00C0-\uFFFF]/.test(t)) return false;
  return !/^[-+]?[\d,.\s]*%?$/.test(t);
}
const clip = (s) => { s = s.trim().replace(/\s+/g, ' '); return s.length > 40 ? s.slice(0, 37) + '…' : s; };

function makeLabeler(model) {
  const wb = model.wb;
  const cache = new Map();
  const runIndex = wb.sheets.map(() => ({ cols: null, rows: null }));

  // sorted list of non-empty positions per column / per row, built the first time a sheet needs labels
  function indexes(si) {
    const ix = runIndex[si];
    if (!ix.cols) {
      const cols = new Map(), rows = new Map();
      for (const c of wb.sheets[si].cells.values()) {
        if (c.k === 'z' && c.g < 0) continue;
        (cols.get(c.c) || cols.set(c.c, []).get(c.c)).push(c.r);
        (rows.get(c.r) || rows.set(c.r, []).get(c.r)).push(c.c);
      }
      ix.cols = new Map([...cols].map(([k, v]) => [k, Int32Array.from(v).sort()]));
      ix.rows = new Map([...rows].map(([k, v]) => [k, Int32Array.from(v).sort()]));
    }
    return ix;
  }

  // start of the contiguous run (gaps of one empty cell are tolerated) that contains position p
  // stopAt(pos), when given, says a one-cell gap may not be crossed upward from the cell at pos (used for titles)
  function runStart(arr, p, stopAt) {
    if (!arr) return p;
    let lo = 0, hi = arr.length - 1, i = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= p) { i = m; lo = m + 1; } else hi = m - 1; }
    if (i < 0) return p;
    while (i > 0 && arr[i] - arr[i - 1] <= 2) { if (stopAt && arr[i] - arr[i - 1] === 2 && stopAt(arr[i - 1])) break; i--; }
    return arr[i];
  }

  function rowLabel(si, r, c) {
    const sh = wb.sheets[si];
    const start = runStart(indexes(si).rows.get(r), c);
    if (start >= c) return null;
    const cell = sh.get(r, start);
    return isLabelText(cell) ? clip(cell.v) : null;
  }
  function colHeader(si, r, c) {
    const sh = wb.sheets[si];
    // a text cell sitting above an empty row is a title or heading, not the header of the data below the gap
    const start = runStart(indexes(si).cols.get(c), r, (pos) => isLabelText(sh.get(pos, c)));
    if (start >= r) return null;
    const cell = sh.get(start, c);
    return isLabelText(cell) ? clip(cell.v) : null;
  }

  function nameFor(si, r1, r2, c1, c2) {
    for (const n of wb.names) {
      if (n.hidden || n.name.startsWith('_xlnm')) continue;
      const m = /^'?([^'!]+)'?!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(n.text.trim());
      if (!m || wb.sheetIndex(m[1]) !== si) continue;
      const a = [+m[3], lettersToCol(m[2])], b = m[4] ? [+m[5], lettersToCol(m[4])] : a;
      if (a[0] === r1 && b[0] === r2 && a[1] === c1 && b[1] === c2) return n.name;
    }
    return null;
  }

  /** Label for a single cell: "Groceries · Jan", a defined name, or null. */
  function cell(si, r, c) {
    const key = si * 34359738368 + r * 16384 + c;
    if (cache.has(key)) return cache.get(key);
    let out = nameFor(si, r, r, c, c);
    if (!out) {
      const rl = rowLabel(si, r, c);
      let ch = colHeader(si, r, c);
      if (ch && GENERIC_HEADERS.has(ch.toLowerCase()) && rl) ch = null;
      out = rl && ch ? `${rl} · ${ch}` : rl || ch || null;
    }
    cache.set(key, out);
    return out;
  }

  /** Label for a rectangle of cells (a block, or a range a formula reads). */
  function rect(si, r1, r2, c1, c2) {
    if (r1 === r2 && c1 === c2) return cell(si, r1, c1);
    const nm = nameFor(si, r1, r2, c1, c2);
    if (nm) return nm;
    if (c1 === c2) { // a column of values: the header names it
      const ch = colHeader(si, r1, c1);
      if (ch) return ch;
      return null;
    }
    if (r1 === r2) return rowLabel(si, r1, c1) || null; // a row of values: the row label
    return null;
  }

  /** Short title for a block on the map. */
  function block(b) {
    const si = b.sheet;
    let l;
    if (b.r1 === b.r2 && b.c1 === b.c2) l = cell(si, b.r1, b.c1);
    else if (b.c1 === b.c2) l = colHeader(si, b.r1, b.c1) || rowLabel(si, b.r1, b.c1);
    else if (b.r1 === b.r2) l = rowLabel(si, b.r1, b.c1) || colHeader(si, b.r1, b.c1);
    else {
      // a table of values: naming it after one column header would be misleading, so name it by its first and last row
      const top = rowLabel(si, b.r1, b.c1), bottom = rowLabel(si, b.r2, b.c1);
      l = top && bottom && top !== bottom ? `${top} … ${bottom}` : (top || null);
    }
    return l;
  }

  return { cell, rect, block, rowLabel, colHeader, addr, rangeText };
}

module.exports = { makeLabeler, isLabelText };
