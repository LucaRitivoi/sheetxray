'use strict';
// Cell address helpers: "B14" <-> (row 14, col 2), ranges, and the 1,048,576 x 16,384 sheet limits.

const MAX_ROW = 1048576;
const MAX_COL = 16384;

function colToLetters(c) {
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = ((c - 1 - m) / 26) | 0; }
  return s;
}

function lettersToCol(s) {
  let c = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i) & 0xdf; // upper-case
    c = c * 26 + (ch - 64);
  }
  return c;
}

function addr(r, c) { return colToLetters(c) + r; }

// "B14" -> {r:14, c:2}; null when it is not a plain cell address
function parseCell(a) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(a);
  if (!m) return null;
  const c = lettersToCol(m[1]), r = parseInt(m[2], 10);
  if (c < 1 || c > MAX_COL || r < 1 || r > MAX_ROW) return null;
  return { r, c };
}

// "B2:D9" or "B2" -> {r1,c1,r2,c2}
function parseRange(a) {
  const parts = String(a).split(':');
  const p1 = parseCell(parts[0]);
  if (!p1) return null;
  const p2 = parts.length > 1 ? parseCell(parts[1]) : p1;
  if (!p2) return null;
  return { r1: Math.min(p1.r, p2.r), c1: Math.min(p1.c, p2.c), r2: Math.max(p1.r, p2.r), c2: Math.max(p1.c, p2.c) };
}

function rangeText(r1, c1, r2, c2) {
  return r1 === r2 && c1 === c2 ? addr(r1, c1) : addr(r1, c1) + ':' + addr(r2, c2);
}

// Numeric key for a cell inside one sheet
const cellKey = (r, c) => r * MAX_COL + (c - 1);
const keyRow = (k) => Math.floor(k / MAX_COL);
const keyCol = (k) => (k % MAX_COL) + 1;

module.exports = { MAX_ROW, MAX_COL, colToLetters, lettersToCol, addr, parseCell, parseRange, rangeText, cellKey, keyRow, keyCol };
