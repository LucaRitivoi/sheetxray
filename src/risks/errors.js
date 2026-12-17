'use strict';
// Error values showing up as results (#DIV/0!, #N/A ...) and #REF! written inside formulas.
// Errors that only spread from another error cell are counted, not listed again.

const { makeRisk, formulaText } = require('./util');
const { instantiate } = require('../analyze');

const MEANING = {
  '#DIV/0!': ['divides by zero', 'Usually an empty or zero total, or an input that was never filled in.'],
  '#REF!': ['points at a cell that no longer exists', 'A row, column or sheet it used was deleted, so the formula lost its source.'],
  '#N/A': ['looked something up and found no match', 'The lookup value is missing from the list, or is written differently (e.g. text vs number).'],
  '#NAME?': ['uses a name or function Excel does not recognise', 'A defined name was deleted or misspelled, or the function needs a newer version of Excel.'],
  '#VALUE!': ['mixes the wrong kinds of values', 'Typically text where a number is needed.'],
  '#NUM!': ['produced a number Excel cannot represent', 'An impossible calculation (like the square root of a negative number).'],
  '#NULL!': ['uses an intersection of ranges that do not overlap', 'Usually a missing comma or colon between references.'],
  '#SPILL!': ['cannot spill its results', 'Something is blocking the cells the result needs.'],
};

function errorRisks(model) {
  const wb = model.wb;
  const out = [];
  const errCells = wb.sheets.map(() => []);
  for (const sh of wb.sheets) for (const c of sh.cells.values()) if (c.k === 'e' && c.g >= 0 && !c.ghost) errCells[sh.index].push(c);

  const totalErr = errCells.reduce((s, a) => s + a.length, 0);
  const isRoot = (cell) => {
    if (totalErr > 4000) return true; // too many to chase; list them all
    const b = model.blocks[cell.b];
    if (!b || b.g < 0) return true;
    for (const t of model.groupRefs(b.g, b.sheet)) {
      if (t.sh < 0) continue;
      const [r1, r2, c1, c2] = instantiate(t, b.kind === 'array' ? b.r1 : cell.r, b.kind === 'array' ? b.c1 : cell.c);
      for (const e of errCells[t.sh]) if (e !== cell && e.r >= r1 && e.r <= r2 && e.c >= c1 && e.c <= c2) return false;
    }
    return true;
  };

  // blocks that contain a #REF! inside the formula text
  const refBlocks = new Set();
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const g = wb.groups[b.g];
    if (g.info && g.info.hasRefErr) {
      refBlocks.add(b.id);
      const cell = wb.sheets[b.sheet].get(b.r1, b.c1);
      out.push(makeRisk(model, {
        check: 'ref-in-formula', severity: 'high', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count,
        title: 'Formula contains #REF!',
        what: `${formulaText(model, cell)} has a broken reference inside it (a cell, row, column or sheet it used was deleted).`,
        why: 'The formula cannot give a meaningful answer, and anything that depends on it is wrong too.',
      }));
    }
  }

  const groups = new Map(); // block|error -> cells
  let cascaded = 0;
  for (const list of errCells) for (const cell of list) {
    if (!isRoot(cell)) { cascaded++; continue; }
    if (cell.v === '#REF!' && refBlocks.has(cell.b)) continue; // already reported with the formula
    const key = cell.b + '|' + cell.v;
    const a = groups.get(key);
    if (a) a.push(cell); else groups.set(key, [cell]);
  }
  for (const cells of groups.values()) {
    const first = cells[0];
    const meaning = MEANING[first.v] || ['returns an error', 'Errors spread to every formula that reads this cell.'];
    const r1 = Math.min(...cells.map((c) => c.r)), r2 = Math.max(...cells.map((c) => c.r));
    const c1 = Math.min(...cells.map((c) => c.c)), c2 = Math.max(...cells.map((c) => c.c));
    out.push(makeRisk(model, {
      check: 'error-value', severity: 'high', sheet: model.blocks[first.b].sheet, r1, c1, r2, c2, count: cells.length,
      key: first.v, cells: cells.slice(0, 20).map((c) => ({ r: c.r, c: c.c })),
      title: `Error value ${first.v}`,
      what: `${formulaText(model, first)} shows ${first.v}: it ${meaning[0]}.${cascaded ? ` (${cascaded} other cell${cascaded > 1 ? 's show' : ' shows'} an error only because ${cascaded > 1 ? 'they read' : 'it reads'} an error.)` : ''}`,
      why: `${meaning[1]} Anything that reads this cell inherits the error.`,
    }));
  }
  return out;
}

module.exports = { errorRisks };
