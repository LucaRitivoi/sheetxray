'use strict';
// Risks about what formulas read: empty cells, other workbooks, numbers stored as text.

const { makeRisk, formulaText } = require('./util');
const { instantiate } = require('../analyze');
const { addr, rangeText } = require('../addr');

// ---- formulas pointing at empty cells ---------------------------------------------------------------
function emptyCellReads(model) {
  const wb = model.wb, out = [];
  const empty = (sheet, r, c) => { const x = wb.sheets[sheet].get(r, c); return !x || (x.k === 'z' && x.g < 0 && !x.ghost); };
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const sh = wb.sheets[b.sheet];
    const refs = model.groupRefs(b.g, b.sheet);
    refs.forEach((t, idx) => {
      if (t.kind !== 'cell' || t.sh < 0 || t.blankOk || t.missing) return;
      if (t.via && t.via.startsWith('table:')) return;
      // every instance in the block must read an empty cell (one blank in a column of inputs is normal)
      let target = null;
      const rows = b.kind === 'array' ? [b.r1, b.r1] : [b.r1, b.r2], cols = b.kind === 'array' ? [b.c1, b.c1] : [b.c1, b.c2];
      for (let r = rows[0]; r <= rows[1]; r++) for (let c = cols[0]; c <= cols[1]; c++) {
        const [tr, , tc] = instantiate(t, r, c);
        if (!empty(t.sh, tr, tc)) return;
        if (!target) target = { sh: t.sh, r: tr, c: tc };
      }
      if (!target) return;
      const where = `${wb.sheets[target.sh].name}!${addr(target.r, target.c)}`;
      const cell = sh.get(b.r1, b.c1);
      out.push(makeRisk(model, {
        check: 'empty-cell-read', severity: 'medium', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count, key: where + '#' + idx,
        title: `Formula reads an empty cell (${where})`,
        what: `${formulaText(model, cell)} reads ${where}, which has nothing in it${t.via ? ` (through the name ${t.via.replace('name:', '')})` : ''}${b.count > 1 ? `; this is the same in all ${b.count} cells of the block` : ''}.`,
        why: 'An empty cell counts as 0, so the formula quietly uses zero (or "") instead of a real value. This often means the input was moved or never filled in.',
      }));
    });
  }
  return out;
}

// ---- links to other workbooks -----------------------------------------------------------------------
function externalLinks(model) {
  const wb = model.wb, out = [];
  const used = new Map(); // ext index -> {block, count}
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const info = wb.groups[b.g].info;
    if (!info) continue;
    for (const ext of info.externals) {
      const u = used.get(ext) || { first: b, count: 0 };
      u.count += b.count;
      used.set(ext, u);
    }
  }
  for (const n of wb.names) {
    const m = /\[(\d+)\]/.exec(n.text);
    if (m && !used.has(+m[1])) used.set(+m[1], { first: null, count: 0, name: n.name });
  }
  const links = wb.externalLinks.length ? wb.externalLinks : [...used.keys()].map((i) => ({ index: i, target: '(unknown file)', sheets: [] }));
  for (const link of links) {
    const u = used.get(link.index);
    const target = link.target || '(unknown file)';
    const base = { check: 'external-link', severity: 'medium', key: String(link.index) };
    const what = `This workbook reads values from another file: ${target}${link.sheets.length ? ` (sheets: ${link.sheets.join(', ')})` : ''}${u && u.count ? `, used by ${u.count} formula${u.count > 1 ? 's' : ''}` : ''}.`;
    const why = 'If the other file is renamed, moved or not shared along with this one, the numbers cannot refresh and Excel shows stale values or warnings. Your numbers also depend on someone else\'s file.';
    if (u && u.first) {
      const b = u.first;
      out.push(makeRisk(model, { ...base, sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: u.count, title: 'Link to another workbook', what, why }));
    } else {
      out.push(makeRisk(model, { ...base, sheet: 0, r1: 1, c1: 1, r2: 1, c2: 1, title: 'Link to another workbook', what: what + ' No formula on the sheets uses it directly (a stale link, or a defined name uses it).', why }));
    }
  }
  return out;
}

// ---- numbers stored as text -------------------------------------------------------------------------
const NUMERIC_TEXT = /^\s*[-+]?\s*[$€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*%?\s*$|^\s*[-+]?\s*[$€£]?\s*\.\d+\s*%?\s*$/;

function textNumbers(model) {
  const wb = model.wb, out = [];
  for (const sh of wb.sheets) {
    const byCol = new Map();
    for (const cell of sh.cells.values()) {
      if (cell.k !== 't' || cell.g >= 0 || typeof cell.v !== 'string' || !NUMERIC_TEXT.test(cell.v)) continue;
      if (!model.isRead(sh.index, cell.r, cell.c)) continue;
      const readers = model.dependentsOfRect(sh.index, cell.r, cell.r, cell.c, cell.c);
      if (!readers.some((x) => x.t && x.t.numeric)) continue;
      const a = byCol.get(cell.c);
      if (a) a.push(cell); else byCol.set(cell.c, [cell]);
    }
    for (const cells of byCol.values()) {
      cells.sort((x, y) => x.r - y.r);
      const first = cells[0];
      const shown = cells.slice(0, 4).map((c) => `${addr(c.r, c.c)} ("${c.v.trim()}")`).join(', ');
      out.push(makeRisk(model, {
        check: 'number-as-text', severity: 'medium', sheet: sh.index, r1: first.r, c1: first.c, r2: cells[cells.length - 1].r, c2: first.c,
        count: cells.length, cells: cells.slice(0, 20).map((c) => ({ r: c.r, c: c.c })),
        title: cells.length === 1 ? 'Number stored as text' : `${cells.length} numbers stored as text`,
        what: `${shown}${cells.length > 4 ? ' …' : ''} look${cells.length === 1 ? 's' : ''} like ${cells.length === 1 ? 'a number' : 'numbers'} but ${cells.length === 1 ? 'is' : 'are'} stored as text, and formulas read ${cells.length === 1 ? 'it' : 'them'} as numbers.`,
        why: 'SUM, AVERAGE and friends silently skip text, so totals come out too low with no error. Retype the cell or convert it to a number.',
      }));
    }
  }
  return out;
}

module.exports = { emptyCellReads, externalLinks, textNumbers, rangeText };
