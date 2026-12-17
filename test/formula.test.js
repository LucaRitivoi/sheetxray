'use strict';
// Formula parser, printer (A1 and R1C1), and the R1C1 key that groups copies of "the same formula".

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFormula, FormulaParseError } = require('../src/formula/parse');
const { toA1, toKey } = require('../src/formula/print');

// parse as if the formula lives in cell (row, col) and print it back in A1 style
const rt = (src, r = 5, c = 5) => toA1(parseFormula(src, r, c), r, c);

test('round trip: references of every kind', () => {
  for (const f of [
    'A1', '$A$1', 'A$1', '$A1', 'A1:B9', '$A$1:$B$9', 'A:A', '$A:$C', '3:3', '$2:$5',
    "'Sheet name'!A1", 'Sheet2!$B$4', "'It''s'!A1:B2", 'Sheet1!A:A', 'Sheet1!2:4',
    'SUM(A1:A10)', 'IF(A1>0,"yes","no")', 'A1+B1*C1-D1/E1^2', '-A1', '(A1+B1)*C1', 'A1&"x"&B1',
    'A1%', '50%*A1', 'TRUE', 'FALSE', '"a""b"', '1.5E3', '.5', 'SUM(A1,,B1)', 'F()', '{1,2;3,4}', '#REF!+1',
    'A1<>B1', 'A1<=B1', 'A1>=B1', 'NOT(A1=B1)',
  ]) assert.equal(rt(f), f, f);
});
test('absolute and relative refs are kept apart (this is what makes shared formulas shift correctly)', () => {
  const ast = parseFormula('A1+$B$2+C$3+$D4', 10, 10);
  assert.equal(toKey(ast), 'R[-9]C[-9]+R2C2+R3C[-7]+R[-6]C4');
  assert.equal(toA1(ast, 20, 20), 'K11+$B$2+M$3+$D14');
});
test('copies of one formula share a key, different formulas do not', () => {
  const k = (f, r, c) => toKey(parseFormula(f, r, c));
  assert.equal(k('A2*B2', 2, 3), k('A3*B3', 3, 3));
  assert.equal(k('A2*B2', 2, 3), k('B2*C2', 2, 4));
  assert.notEqual(k('A2*B2', 2, 3), k('A3*B2', 3, 3));
  assert.notEqual(k('SUM(A1:A9)', 10, 1), k('SUM(A1:A8)', 10, 1));
});
test('sheet names that look like cells are quoted when printed', () => {
  assert.equal(rt("'Q1'!C4"), "'Q1'!C4");
  assert.equal(rt('Q1!C4'), "'Q1'!C4");
});
test('3D references, quoted and unquoted', () => {
  const a = parseFormula('SUM(Q1:Q4!C10)', 1, 1);
  const b = parseFormula("SUM('Q1:Q4'!C10)", 1, 1);
  assert.deepEqual(a.args[0].sheet, { name: 'Q1', to: 'Q4' });
  assert.deepEqual(b.args[0].sheet, { name: 'Q1:Q4' });
  const c = parseFormula('SUM(Sheet1:Sheet3!A1:B2)', 1, 1);
  assert.deepEqual(c.args[0].sheet, { name: 'Sheet1', to: 'Sheet3' });
  assert.equal(c.args[0].t, 'range');
});
test('functions: names are upper-cased and _xlfn. / _xlws. prefixes are stripped for display', () => {
  const f = parseFormula('_xlfn.XLOOKUP(A1,B:B,C:C)', 1, 1);
  assert.equal(f.name, 'XLOOKUP');
  assert.equal(f.raw, '_xlfn.XLOOKUP');
  assert.equal(parseFormula('_xlfn._xlws.SORT(A1:A9)', 1, 1).name, 'SORT');
  assert.equal(parseFormula('sum(a1)', 1, 1).name, 'SUM');
  assert.equal(parseFormula('_xlfn.STDEV.S(A1:A5)', 1, 1).name, 'STDEV.S');
});
test('function names that look like cell references are still functions (LOG10, ATAN2)', () => {
  assert.equal(parseFormula('LOG10(A1)', 1, 1).t, 'fn');
  assert.equal(parseFormula('LOG10(A1)', 1, 1).name, 'LOG10');
  assert.equal(parseFormula('ATAN2(A1,B1)', 1, 1).name, 'ATAN2');
});
test('operator precedence follows Excel (negation binds tighter than ^, left-associative ^)', () => {
  const p = (s) => parseFormula(s, 1, 1);
  assert.equal(p('1+2*3').op, '+');
  assert.equal(p('1+2*3').r.op, '*');
  assert.equal(p('-2^2').op, '^', '-2^2 is (-2)^2 = 4 in Excel');
  assert.equal(p('2^3^2').l.op, '^', '2^3^2 is (2^3)^2 in Excel');
  assert.equal(p('A1&B1=C1').op, '=', 'comparison is lowest');
  assert.equal(p('1+2&3').op, '&');
  assert.equal(p('10%*2').t, 'bin');
  assert.equal(p('10%*2').l.t, 'pct');
});
test('names, structured references, external references, errors', () => {
  assert.deepEqual(parseFormula('SavingsGoal', 1, 1), { t: 'name', name: 'SavingsGoal', sheet: null });
  const s = parseFormula('Inventory[[#This Row],[Qty]]*Inventory[Value]', 1, 1);
  assert.equal(s.l.t, 'struct');
  assert.equal(s.l.table, 'Inventory');
  assert.equal(s.l.spec, '[#This Row],[Qty]');
  assert.equal(s.r.spec, 'Value');
  assert.equal(parseFormula('SUM(Table1[[Col 1]:[Col 3]])', 1, 1).args[0].spec, '[Col 1]:[Col 3]');
  assert.equal(parseFormula("Table1[Col '[x']]", 1, 1).spec, "Col '[x']");
  assert.equal(parseFormula('[@Qty]', 1, 1).t, 'struct');
  const e = parseFormula("[1]Sheet1!A1+'[2]My Sheet'!$B$2", 1, 1);
  assert.deepEqual(e.l.sheet, { name: 'Sheet1', ext: 1 });
  assert.deepEqual(e.r.sheet, { name: 'My Sheet', ext: 2 });
  assert.equal(parseFormula('Sheet1!#REF!', 1, 1).t, 'err');
  assert.equal(parseFormula('Sheet1!MyName', 1, 1).t, 'name');
});
test('intersection, union, range operator, implicit intersection', () => {
  assert.equal(parseFormula('SUM(A1:B5 B3:C7)', 1, 1).args[0].t, 'isect');
  assert.equal(parseFormula('SUM((A1,B5,C7))', 1, 1).args[0].e.t, 'union');
  assert.equal(parseFormula('SUM(A1:INDEX(B:B,5))', 1, 1).args[0].t, 'rangeop');
  assert.equal(parseFormula('@A1:A5', 1, 1).t, 'at');
});
test('missing arguments and empty calls', () => {
  assert.equal(parseFormula('IF(A1,,3)', 1, 1).args[1].t, 'empty');
  assert.equal(parseFormula('NOW()', 1, 1).args.length, 0);
});
test('whitespace and newlines inside formulas', () => {
  assert.equal(rt('SUM( A1 ,\n  B1 )'), 'SUM(A1,B1)');
});
test('bad formulas throw FormulaParseError (and never crash the loader)', () => {
  for (const f of ['SUM(', 'A1+', '"unterminated', '1 +* 2', 'A1)', 'IF(A1,2', '{1,2', "'Sheet!A1", '#BOGUS!']) {
    assert.throws(() => parseFormula(f, 1, 1), FormulaParseError, f);
  }
});
test('column letters beyond XFD are names, not cells', () => {
  assert.equal(parseFormula('XFE1', 1, 1).t, 'name');
  assert.equal(parseFormula('XFD1', 1, 1).t, 'ref');
});
test('deep nesting does not blow up', () => {
  const f = 'IF('.repeat(60) + 'A1' + ',1)'.repeat(60);
  assert.equal(parseFormula(f, 1, 1).t, 'fn');
});
