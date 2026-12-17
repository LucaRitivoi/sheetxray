'use strict';
// Shared helpers for the risk checks: building a risk record, and small geometry/formula helpers.

const { rangeText } = require('../addr');
const { printAst } = require('../formula/print');
const { adviceFor } = require('./advice');

const SEVERITY_RANK = { high: 3, medium: 2, low: 1 };

/**
 * Build one risk. o = { check, severity, sheet (index), r1,c1,r2,c2, title, what, why, count?, key?, cells? }
 * `check` is the stable machine name (e.g. "inconsistent-formula"); `title` is the human headline.
 */
function makeRisk(model, o) {
  const sheet = model.wb.sheets[o.sheet];
  const range = rangeText(o.r1, o.c1, o.r2, o.c2);
  return {
    id: `${o.check}|${o.sheet}|${range}|${o.key || ''}`,
    check: o.check,
    severity: o.severity,
    sheet: sheet.name,
    sheetIndex: o.sheet,
    range,
    r1: o.r1, c1: o.c1, r2: o.r2, c2: o.c2,
    cell: { r: o.r1, c: o.c1 },
    title: o.title,
    what: o.what,
    why: o.why,
    todo: adviceFor(o.check), // "what to check", in plain words
    count: o.count || 1,
    cells: o.cells || null,
  };
}

const where = (model, sheet, range) => `${model.wb.sheets[sheet].name}!${range}`;

/** The A1 text of the formula held by the cell at (r,c). */
function formulaText(model, cell) {
  const g = model.wb.groups[cell.g];
  if (g.bad) return '=' + g.key.replace(/^BAD:/, '');
  const b = cell.b >= 0 ? model.blocks[cell.b] : null;
  const [ar, ac] = b && b.kind === 'array' ? [b.r1, b.c1] : [cell.r, cell.c];
  return '=' + printAst(g.ast, { mode: 'a1', ar, ac });
}

/** Same shape of formula with every operand replaced by "_": two formulas with the same skeleton differ only in what they point at. */
function skeleton(g) {
  if (g._skel !== undefined) return g._skel;
  const sk = (n) => {
    switch (n.t) {
      case 'ref': case 'range': case 'name': case 'struct': case 'num': case 'str': case 'bool': return '_';
      case 'fn': return n.name + '(' + n.args.map(sk).join(',') + ')';
      case 'bin': return sk(n.l) + n.op + sk(n.r);
      case 'un': return n.op + sk(n.e);
      case 'at': return '@' + sk(n.e);
      case 'pct': return sk(n.e) + '%';
      case 'paren': return '(' + sk(n.e) + ')';
      case 'union': return n.items.map(sk).join(',');
      default: return n.t;
    }
  };
  g._skel = g.bad ? 'BAD' : sk(g.ast);
  return g._skel;
}

const isFormulaCell = (c) => !!c && c.g >= 0 && !c.ghost && !c.arr;
const isNumber = (c) => !!c && c.k === 'n';

module.exports = { SEVERITY_RANK, makeRisk, where, formulaText, skeleton, isFormulaCell, isNumber };
