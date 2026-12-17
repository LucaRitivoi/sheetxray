'use strict';
// Copy-paste mistakes:
//  - inconsistent formula: one cell differs from neighbours that all agree with each other
//  - typed number where a formula belongs: a constant sitting in the middle of a run of identical formulas
//  - total that misses rows: SUM/AVERAGE that stops just short of numbers right next to its range

const { makeRisk, formulaText, skeleton, isFormulaCell, isNumber } = require('./util');
const { instantiate } = require('../analyze');
const { addr, rangeText } = require('../addr');
const { printAst, walk } = require('../formula/print');

const AXES = [
  { name: 'row', dr: 0, dc: 1 },
  { name: 'column', dr: 1, dc: 0 },
];

function neighbours(sh, cell, ax, k) { return sh.get(cell.r + ax.dr * k, cell.c + ax.dc * k); }

// "A, B, C all flank me and agree": the cell on each side is a plain formula of the same group,
// and at least one cell further out agrees too (so the pattern is real, not a coincidence of two).
function flankGroup(sh, cell, ax) {
  const a = neighbours(sh, cell, ax, -1), b = neighbours(sh, cell, ax, 1);
  if (!isFormulaCell(a) || !isFormulaCell(b) || a.g !== b.g) return -1;
  const a2 = neighbours(sh, cell, ax, -2), b2 = neighbours(sh, cell, ax, 2);
  if (!(isFormulaCell(a2) && a2.g === a.g) && !(isFormulaCell(b2) && b2.g === b.g)) return -1;
  return a.g;
}

function inconsistentFormulas(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.kind !== 'formula' || b.count !== 1) continue; // a lone cell: bigger blocks are deliberate patterns
    const sh = wb.sheets[b.sheet];
    const cell = sh.get(b.r1, b.c1);
    const own = wb.groups[cell.g];
    for (const ax of AXES) {
      const fg = flankGroup(sh, cell, ax);
      if (fg < 0 || fg === cell.g) continue;
      const other = wb.groups[fg];
      if (skeleton(other) !== skeleton(own)) continue; // a different kind of formula (e.g. a subtotal), not a slip
      const mine = formulaText(model, cell);
      const theirs = '=' + printAst(other.ast, { mode: 'a1', ar: cell.r, ac: cell.c });
      out.push(makeRisk(model, {
        check: 'inconsistent-formula', severity: 'high', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, key: ax.name,
        title: 'Formula differs from its neighbours',
        what: `${addr(cell.r, cell.c)} holds ${mine}, but the cells on both sides of it in this ${ax.name} all follow the pattern ${theirs} (as it would read here).`,
        why: 'This is the classic copy-and-paste slip: one cell was edited or filled differently, so it quietly calculates something else than the rest.',
      }));
      break;
    }
  }
  return out;
}

function overwrittenFormulas(model) {
  const wb = model.wb, out = [];
  for (const sh of wb.sheets) {
    for (const cell of sh.cells.values()) {
      if (cell.k !== 'n' || cell.g >= 0 || cell.ghost) continue;
      for (const ax of AXES) {
        const fg = flankGroup(sh, cell, ax);
        if (fg < 0) continue;
        // a whole column of typed inputs between two formula columns is deliberate: skip when typed numbers sit on both sides of it, across the flanks
        const p1 = neighbours(sh, cell, { dr: ax.dc, dc: ax.dr }, -1), p2 = neighbours(sh, cell, { dr: ax.dc, dc: ax.dr }, 1);
        if (p1 && p2 && p1.g < 0 && p1.k === 'n' && p2.g < 0 && p2.k === 'n') continue;
        const nb = neighbours(sh, cell, ax, -1);
        const theirs = '=' + printAst(wb.groups[fg].ast, { mode: 'a1', ar: cell.r, ac: cell.c });
        out.push(makeRisk(model, {
          check: 'overwritten-formula', severity: 'high', sheet: sh.index, r1: cell.r, c1: cell.c, r2: cell.r, c2: cell.c,
          title: 'A formula was overwritten with a typed number',
          what: `${addr(cell.r, cell.c)} contains the typed number ${cell.v}, but every neighbour in this ${ax.name} holds the formula ${theirs} (as it would read here).`,
          why: 'The typed number will not update when the inputs change, so this cell silently goes stale. This is how wrong totals sneak in.',
        }));
        break;
      }
    }
  }
  return out;
}

// ---- totals that miss rows -------------------------------------------------------------------
// A SUM/AVERAGE over one column (or row) that stops just short of numbers right beside it.
// "Just short" is strict on purpose: one or two stray numbers directly next to the range. A range that
// ends beside a long run of other numbers (HW1-HW6 next to the quiz columns) is a different category, not a slip.
const AGG = new Set(['SUM', 'AVERAGE']);
const MAX_MISSED = 2;
const looksLikeYear = (c) => c.g < 0 && Number.isInteger(c.v) && c.v >= 1900 && c.v <= 2100;

// does the formula in this cell read (part of) the given rectangle? then it is a total of that range, not a data point
function readsRect(model, cell, rect) {
  if (cell.g < 0) return false;
  const b = model.blocks[cell.b];
  if (!b) return false;
  for (const t of model.groupRefs(b.g, b.sheet)) {
    if (t.sh !== b.sheet) continue;
    const [r1, r2, c1, c2] = instantiate(t, b.kind === 'array' ? b.r1 : cell.r, b.kind === 'array' ? b.c1 : cell.c);
    if (r1 <= rect[1] && r2 >= rect[0] && c1 <= rect[3] && c2 >= rect[2]) return true;
  }
  return false;
}

// numbers directly beyond one end of the range, walking away from it (dr/dc = direction)
function stray(model, sh, r, c, dr, dc, rect, self, isStart) {
  const run = [];
  for (let k = 1; k <= MAX_MISSED + 1; k++) {
    const x = sh.get(r + dr * k, c + dc * k);
    if (!isNumber(x) || (x.r === self[0] && x.c === self[1])) break;
    run.push(x);
  }
  if (!run.length || run.length > MAX_MISSED) return null;
  if (run.some((x) => readsRect(model, x, rect))) return null; // a subtotal of the range itself
  if (isStart && run.some(looksLikeYear)) return null; // a year header above a column of data
  return run;
}

function totalsMissingRows(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.kind !== 'formula') continue;
    const g = wb.groups[b.g];
    if (g.bad || !g.info || ![...g.info.funcs].some((f) => AGG.has(f))) continue;
    const calls = [];
    walk(g.ast, (n) => { if (n.t === 'fn' && AGG.has(n.name)) for (const a of n.args) if (a.t === 'range' && a.kind === 'cell' && !a.sheet) calls.push({ fn: n.name, node: a }); return true; });
    if (!calls.length) continue;
    const sh = wb.sheets[b.sheet];
    const flagged = [];
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) {
      for (const call of calls) {
        const n = call.node;
        const abs = (p) => [p.rAbs ? p.r : r + p.r, p.cAbs ? p.c : c + p.c];
        const [ra, ca] = abs(n.a), [rb, cb] = abs(n.b);
        const r1 = Math.min(ra, rb), r2 = Math.max(ra, rb), c1 = Math.min(ca, cb), c2 = Math.max(ca, cb);
        let dr, dc;
        if (c1 === c2 && c === c1 && r2 > r1) { dr = 1; dc = 0; } // a column total sitting in its own column
        else if (r1 === r2 && r === r1 && c2 > c1) { dr = 0; dc = 1; } // a row total sitting in its own row
        else continue;
        const rect = [r1, r2, c1, c2];
        const len = (r2 - r1 + 1) * (c2 - c1 + 1);
        const after = stray(model, sh, r2, c2, dr, dc, rect, [r, c], false);
        const before = after ? null : stray(model, sh, r1, c1, -dr, -dc, rect, [r, c], true);
        const run = after || before;
        if (!run || run.length >= len) continue;
        flagged.push({ r, c, miss: run, fn: call.fn, range: rangeText(r1, c1, r2, c2) });
      }
    }
    if (!flagged.length) continue;
    const cells = flagged.map((f) => ({ r: f.r, c: f.c }));
    const first = flagged[0];
    const missText = [...new Set(flagged.flatMap((f) => f.miss.map((x) => addr(x.r, x.c))))];
    const cell0 = sh.get(first.r, first.c);
    out.push(makeRisk(model, {
      check: 'total-misses-rows', severity: 'high', sheet: b.sheet,
      r1: Math.min(...cells.map((x) => x.r)), c1: Math.min(...cells.map((x) => x.c)), r2: Math.max(...cells.map((x) => x.r)), c2: Math.max(...cells.map((x) => x.c)),
      count: flagged.length, cells: cells.slice(0, 20),
      title: `${first.fn === 'AVERAGE' ? 'Average' : 'Total'} stops short of numbers next to it`,
      what: `${formulaText(model, cell0)} covers ${first.range}, but ${missText.slice(0, 4).join(', ')}${missText.length > 4 ? ' …' : ''} sits right next to that range and holds a number that is left out.`,
      why: 'A row or column was probably added after the formula was written (or the range was dragged too short), so the result is understated without any warning.',
    }));
  }
  return out;
}

module.exports = { inconsistentFormulas, overwrittenFormulas, totalsMissingRows };
