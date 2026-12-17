'use strict';
// Every risk check, tested both ways: it flags the mistake, and it does NOT flag a correct sheet.
// ("False positives are worse than misses": the negative tests matter as much as the positive ones.)

const test = require('node:test');
const assert = require('node:assert/strict');
const { fromSpec, sheet, risksOf } = require('./helpers/analyze');
const { healthScore } = require('../src/risks');

// a column A of numbers and a column B of formulas `A{r}*2`, with optional overrides
function column(n, override = {}) {
  const cells = {};
  for (let r = 1; r <= n; r++) {
    cells[`A${r}`] = r;
    cells[`B${r}`] = override[r] !== undefined ? override[r] : { f: `A${r}*2`, v: r * 2 };
  }
  return cells;
}
const checks = (res) => res.risks.map((r) => r.check).sort();

// ---- inconsistent formula ----------------------------------------------------------------------
test('inconsistent: a lone different formula in the middle of a run is flagged', () => {
  const res = sheet(column(7, { 4: { f: 'A4*3', v: 12 } }));
  const r = risksOf(res, 'inconsistent-formula');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'B4');
  assert.equal(r[0].severity, 'high');
});
test('inconsistent: a correct column is not flagged', () => {
  assert.equal(risksOf(sheet(column(7)), 'inconsistent-formula').length, 0);
});
test('inconsistent: a subtotal of a different kind inside the run is not a slip', () => {
  const res = sheet(column(7, { 4: { f: 'SUM(B1:B3)', v: 12 } }));
  assert.equal(risksOf(res, 'inconsistent-formula').length, 0);
});
test('inconsistent: the last cell of a run (a total, say) is not flagged', () => {
  const res = sheet(column(7, { 7: { f: 'A7*3', v: 21 } }));
  assert.equal(risksOf(res, 'inconsistent-formula').length, 0);
});
test('inconsistent: a whole deliberate column between two formula columns is not flagged', () => {
  const cells = {};
  for (let r = 1; r <= 6; r++) { cells[`A${r}`] = { f: `D${r}+1`, v: 1 }; cells[`B${r}`] = { f: `D${r}*2`, v: 1 }; cells[`C${r}`] = { f: `D${r}+1`, v: 1 }; cells[`D${r}`] = r; }
  // column B is different from A and C on every row: a design choice, not a slip
  cells.A1 = { f: 'D1+1', v: 1 };
  assert.equal(risksOf(sheet(cells), 'inconsistent-formula').length, 0);
});
test('inconsistent: works across a row too', () => {
  const cells = {};
  for (let c = 1; c <= 7; c++) { const L = 'ABCDEFG'[c - 1]; cells[`${L}1`] = c; cells[`${L}2`] = { f: c === 4 ? `${L}1*9` : `${L}1*2`, v: 0 }; }
  const r = risksOf(sheet(cells), 'inconsistent-formula');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'D2');
});

// ---- typed number over a formula --------------------------------------------------------------------
test('overwritten: a typed number in the middle of a run of formulas is flagged', () => {
  const res = sheet(column(7, { 4: 99 }));
  const r = risksOf(res, 'overwritten-formula');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'B4');
  assert.match(r[0].what, /99/);
});
test('overwritten: a column of typed inputs between formula columns is not flagged', () => {
  const cells = {};
  for (let r = 1; r <= 6; r++) { cells[`A${r}`] = { f: `B${r}*2`, v: 0 }; cells[`B${r}`] = r; cells[`C${r}`] = { f: `B${r}*2`, v: 0 }; }
  assert.equal(risksOf(sheet(cells), 'overwritten-formula').length, 0);
});
test('overwritten: a typed number at the end of a run (a manual last row) is not flagged', () => {
  assert.equal(risksOf(sheet(column(7, { 7: 99 })), 'overwritten-formula').length, 0);
});
test('overwritten: text between formulas is not a typed number', () => {
  assert.equal(risksOf(sheet(column(7, { 4: 'n/a' })), 'overwritten-formula').length, 0);
});

// ---- totals that miss rows -------------------------------------------------------------------------------
test('total misses: a SUM that stops one cell short of a number is flagged (and AVERAGE too)', () => {
  const cells = { A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, A7: { f: 'SUM(A1:A4)', v: 10 }, B1: 1, B2: 2, B3: 3, B4: 4, B5: 5, B7: { f: 'AVERAGE(B1:B4)', v: 2.5 } };
  const r = risksOf(sheet(cells), 'total-misses-rows');
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.severity === 'high'));
  assert.match(r[0].what, /A5/);
});
test('total misses: a correct total, directly below or with a gap, is not flagged', () => {
  const ok = { A1: 1, A2: 2, A3: 3, A4: { f: 'SUM(A1:A3)', v: 6 }, B1: 1, B2: 2, B3: 3, B5: { f: 'SUM(B1:B3)', v: 6 } };
  assert.equal(risksOf(sheet(ok), 'total-misses-rows').length, 0);
});
test('total misses: a row total that stops short is flagged', () => {
  const cells = { A1: 1, B1: 2, C1: 3, D1: 4, F1: { f: 'SUM(A1:C1)', v: 6 } };
  const r = risksOf(sheet(cells), 'total-misses-rows');
  assert.equal(r.length, 1);
  assert.match(r[0].what, /D1/);
});
test('total misses: a range next to a long run of other numbers (HW1-HW6 beside quiz columns) is not a slip', () => {
  const cells = { A1: 1, B1: 2, C1: 3, D1: 4, E1: 5, F1: 6, G1: { f: 'AVERAGE(A1:C1)', v: 2 } };
  assert.equal(risksOf(sheet(cells), 'total-misses-rows').length, 0);
});
test('total misses: a year header above a column is not "a number that was missed"', () => {
  const cells = { B1: 2024, B2: 10, B3: 20, B4: { f: 'SUM(B2:B3)', v: 30 } };
  assert.equal(risksOf(sheet(cells), 'total-misses-rows').length, 0);
});
test('total misses: a neighbour that is itself a total of the range is not missed data', () => {
  const cells = { A1: 1, A2: 2, A3: 3, A4: { f: 'SUM(A1:A3)', v: 6 }, A6: { f: 'AVERAGE(A1:A3)', v: 2 } };
  assert.equal(risksOf(sheet(cells), 'total-misses-rows').length, 0);
});
test('total misses: a SUM sitting in a different column from its range is left alone', () => {
  const cells = { A1: 1, A2: 2, A3: 3, A4: 4, C1: { f: 'SUM(A1:A3)', v: 6 } };
  assert.equal(risksOf(sheet(cells), 'total-misses-rows').length, 0);
});
test('total misses: a subtotal followed by more data is fine', () => {
  const cells = { A1: 1, A2: 2, A3: { f: 'SUM(A1:A2)', v: 3 }, A4: 4, A5: 5, A6: { f: 'SUM(A4:A5)', v: 9 } };
  assert.equal(risksOf(sheet(cells), 'total-misses-rows').length, 0);
});

// ---- hardcoded numbers --------------------------------------------------------------------------------------
const hardcoded = (f) => risksOf(sheet({ A1: 5, B1: { f, v: 0 } }), 'hardcoded-number').map((r) => r.title);
test('hardcoded: a rate typed into a formula is flagged', () => {
  assert.deepEqual(hardcoded('A1*1.07'), ['Hardcoded number 1.07 inside a formula']);
  assert.deepEqual(hardcoded('IF(A1>500,A1,0)'), ['Hardcoded number 500 inside a formula']);
  assert.deepEqual(hardcoded('A1*5%'), ['Hardcoded number 5 inside a formula']);
});
test('hardcoded: obvious numbers and settings arguments are not flagged', () => {
  for (const f of ['A1+1', 'A1*2', 'A1/12', 'A1*24', 'A1*100', 'IF(A1=0,0,A1)', 'ROUND(A1,2)', 'ROUND(A1,0)', 'VLOOKUP(A1,A1:B5,2,FALSE)', 'VLOOKUP(A1,A1:B5,2,TRUE)',
    'MATCH(A1,A1:A5,0)', 'INDEX(A1:B5,2,1)', 'LEFT("abc",2)', 'EDATE(A1,1)', 'MOD(A1,2)', 'A1^2', 'SUM(A1:A5)/COUNT(A1:A5)', '-A1', '-1*A1', 'DATE(2024,1,1)+A1', 'LARGE(A1:A5,3)', 'CHOOSE(2,A1,A2)']) {
    assert.deepEqual(hardcoded(f), [], f);
  }
});
test('hardcoded: a formula that is only a typed number has nothing to point at, so it is not flagged', () => {
  assert.deepEqual(hardcoded('1500'), []);
});
test('hardcoded: the same literal in a whole column is reported once for the block', () => {
  const cells = {};
  for (let r = 1; r <= 6; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: `A${r}*1.5`, v: 0 }; }
  const r = risksOf(sheet(cells), 'hardcoded-number');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'B1:B6');
  assert.equal(r[0].count, 6);
});
test('hardcoded: array constants are data, not assumptions', () => {
  assert.deepEqual(hardcoded('SUMPRODUCT(A1:A5,{1,2,3,4,5})'), []);
});

// ---- empty cells ----------------------------------------------------------------------------------------------------
test('empty reads: a formula whose input cell is empty is flagged once for the whole block', () => {
  const cells = {};
  for (let r = 1; r <= 4; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: `A${r}*$D$1`, v: 0 }; }
  const r = risksOf(sheet(cells), 'empty-cell-read');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'B1:B4');
  assert.match(r[0].title, /S!D1/);
  assert.equal(r[0].severity, 'medium');
});
test('empty reads: filled inputs, ranges over blanks, and a single blank in a column of inputs are fine', () => {
  const ok = { A1: 1, A2: 2, B1: 0.5, C1: { f: 'A1*B1', v: 0.5 }, C2: { f: 'SUM(A1:A9)', v: 3 } };
  assert.equal(risksOf(sheet(ok), 'empty-cell-read').length, 0);
  const cells = {};
  for (let r = 1; r <= 5; r++) { if (r !== 3) cells[`A${r}`] = r; cells[`B${r}`] = { f: `A${r}*2`, v: 0 }; }
  assert.equal(risksOf(sheet(cells), 'empty-cell-read').length, 0);
});
test('empty reads: asking whether a cell is blank is exactly what blank cells are for', () => {
  for (const f of ['IF(ISBLANK(D1),0,1)', 'IF(D1="",0,1)', 'COUNTBLANK(D1)', 'IF(D1<>"",1,0)', 'ISNUMBER(D1)']) {
    assert.equal(risksOf(sheet({ A1: 1, B1: { f, v: 0 } }), 'empty-cell-read').length, 0, f);
  }
});
test('empty reads: a defined name that points at an empty cell is flagged', () => {
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: 5, B1: { f: 'A1*Rate', v: 0 } } }], names: [{ name: 'Rate', ref: 'S!$D$4' }] });
  assert.equal(risksOf(res, 'empty-cell-read').length, 1);
});

// ---- external links ------------------------------------------------------------------------------------------------------
test('external links: a formula that reads another workbook is flagged with the file name', () => {
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: { f: "'[1]Sheet1'!B2*2", v: 0 }, A2: { f: '[1]Sheet1!$B$3', v: 0 } } }], externalLinks: [{ target: 'file:///C:/Finance/budget.xlsx', sheets: ['Sheet1'] }] });
  const r = risksOf(res, 'external-link');
  assert.equal(r.length, 1);
  assert.equal(r[0].severity, 'medium');
  assert.match(r[0].what, /budget\.xlsx/);
  assert.equal(r[0].count, 2);
});
test('external links: a stale link that no formula uses is still reported', () => {
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: 1 } }], externalLinks: [{ target: 'old.xlsx' }] });
  assert.equal(risksOf(res, 'external-link').length, 1);
});
test('external links: none, none reported', () => {
  assert.equal(risksOf(sheet({ A1: 1, B1: { f: 'A1+1', v: 2 } }), 'external-link').length, 0);
});

// ---- numbers stored as text ------------------------------------------------------------------------------------------------------
test('number as text: "315" read by a SUM is flagged', () => {
  const res = sheet({ A1: 10, A2: '315', A3: 20, B1: { f: 'SUM(A1:A3)', v: 30 } });
  const r = risksOf(res, 'number-as-text');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'A2');
});
test('number as text: also with currency, thousands separators and percent', () => {
  const res = sheet({ A1: '$1,200.50', A2: '12%', A3: ' 42 ', B1: { f: 'SUM(A1:A3)', v: 0 } });
  assert.equal(risksOf(res, 'number-as-text')[0].count, 3);
});
test('number as text: not read, not numeric, or read as a lookup key are not flagged', () => {
  assert.equal(risksOf(sheet({ A1: '315', B1: 5 }), 'number-as-text').length, 0, 'nobody reads it');
  assert.equal(risksOf(sheet({ A1: 'abc', A2: '12abc', A3: 'N/A', B1: { f: 'SUM(A1:A3)', v: 0 } }), 'number-as-text').length, 0, 'not numeric');
  const lookup = { A1: '1001', B1: 'Widget', D1: { f: 'VLOOKUP("1001",A1:B1,2,FALSE)', v: 'Widget' } };
  assert.equal(risksOf(sheet(lookup), 'number-as-text').length, 0, 'IDs used as lookup keys are text on purpose');
});

// ---- error values ----------------------------------------------------------------------------------------------------------------------
test('errors: an error result is flagged once, and cells that only inherit it are not listed again', () => {
  const res = sheet({ A1: 0, B1: { f: '1/A1', v: '#DIV/0!', t: 'e' }, B2: { f: 'B1+1', v: '#DIV/0!', t: 'e' }, B3: { f: 'SUM(B1:B2)', v: '#DIV/0!', t: 'e' } });
  const r = risksOf(res, 'error-value');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'B1');
  assert.match(r[0].what, /2 other cells show an error/);
});
test('errors: #N/A, #VALUE! and friends get their own plain explanation', () => {
  const res = sheet({ A1: { f: 'NA()', v: '#N/A', t: 'e' }, A3: { f: '"a"+1', v: '#VALUE!', t: 'e' } });
  assert.deepEqual(risksOf(res, 'error-value').map((r) => r.title).sort(), ['Error value #N/A', 'Error value #VALUE!']);
});
test('errors: #REF! written inside a formula is flagged even when the cached value is fine', () => {
  const res = sheet({ A1: 5, B1: { f: 'A1+#REF!', v: 5 } });
  assert.equal(risksOf(res, 'ref-in-formula').length, 1);
});
test('errors: a normal workbook has none', () => {
  assert.equal(risksOf(sheet(column(5)), 'error-value').length, 0);
});

// ---- circular references ------------------------------------------------------------------------------------------------------------------
test('circular: a cell that reads itself', () => {
  const r = risksOf(sheet({ A1: { f: 'A1+1', v: 0 } }), 'circular-reference');
  assert.equal(r.length, 1);
  assert.equal(r[0].severity, 'high');
});
test('circular: two cells that read each other, and a cycle across sheets', () => {
  assert.equal(risksOf(sheet({ A1: { f: 'B1+1', v: 0 }, B1: { f: 'A1+1', v: 0 } }), 'circular-reference').length, 1);
  const res = fromSpec({ sheets: [{ name: 'X', cells: { A1: { f: 'Y!A1', v: 0 } } }, { name: 'Y', cells: { A1: { f: 'X!A1', v: 0 } } }] });
  assert.equal(risksOf(res, 'circular-reference').length, 1);
});
test('circular: a total that includes itself through a range', () => {
  const res = sheet({ A1: 1, A2: 2, A3: { f: 'SUM(A1:A3)', v: 0 } });
  assert.equal(risksOf(res, 'circular-reference').length, 1);
});
test('circular: a running total (each cell reads the one above) is NOT circular', () => {
  const cells = { A1: 1, B1: { f: 'A1', v: 1 } };
  for (let r = 2; r <= 50; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: `B${r - 1}+A${r}`, v: 0 }; }
  assert.equal(risksOf(sheet(cells), 'circular-reference').length, 0);
});
test('circular: a growing SUM over cells above is NOT circular', () => {
  const cells = {};
  for (let r = 1; r <= 30; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: `SUM(A$1:A${r})`, v: 0 }; cells[`C${r}`] = { f: `SUM(B$1:B${r})`, v: 0 }; }
  assert.equal(risksOf(sheet(cells), 'circular-reference').length, 0);
});
test('circular: a long chain that ends at a constant is fine', () => {
  const cells = { A1: 1 };
  for (let r = 2; r <= 200; r++) cells[`A${r}`] = { f: `A${r - 1}+1`, v: r };
  assert.equal(risksOf(sheet(cells), 'circular-reference').length, 0);
});
test('circular: several loops involving the same blocks are one risk', () => {
  const cells = {};
  for (const c of 'ABC') { cells[`${c}1`] = { f: `${c}2+1`, v: 0 }; cells[`${c}2`] = { f: `${c}1+1`, v: 0 }; }
  const r = risksOf(sheet(cells), 'circular-reference');
  assert.equal(r.length, 1);
  assert.equal(r[0].range, 'A1:C2');
});

// ---- hidden things ----------------------------------------------------------------------------------------------------------------------------------
test('hidden: a hidden sheet, a very hidden sheet, a hidden row and a hidden column that hold formulas or inputs are Low', () => {
  const res = fromSpec({ sheets: [
    { name: 'Main', cells: { A1: 1, A2: { f: 'A1+1', v: 2 }, B1: 5, C3: 7 }, hiddenRows: [2], hiddenCols: [[2, 2]] },
    { name: 'Weights', state: 'veryHidden', cells: { A1: 0.3 } },
    { name: 'Scratch', state: 'hidden', cells: { A1: { f: '1+1', v: 2 } } },
  ] });
  assert.deepEqual(checks(res).filter((c) => c.startsWith('hidden') || c.startsWith('very')), ['hidden-column', 'hidden-row', 'hidden-sheet', 'very-hidden-sheet']);
  assert.ok(res.risks.filter((r) => /hidden/.test(r.check)).every((r) => r.severity === 'low'));
});
test('hidden: empty hidden rows and hidden sheets with only text are not worth mentioning', () => {
  const res = fromSpec({ sheets: [{ name: 'Main', cells: { A1: 'title' }, hiddenRows: [5] }, { name: 'Notes', state: 'hidden', cells: { A1: 'just words' } }] });
  assert.deepEqual(res.risks, []);
});

// ---- volatile / complexity / unused --------------------------------------------------------------------------------------------------------------------------
test('volatile: INDIRECT, OFFSET, NOW, TODAY, RAND are Low; ordinary functions are not', () => {
  for (const f of ['INDIRECT("A"&1)', 'OFFSET(A1,1,1)', 'NOW()', 'TODAY()', 'RAND()']) assert.equal(risksOf(sheet({ A1: 1, B1: { f, v: 0 } }), 'volatile-function').length, 1, f);
  assert.equal(risksOf(sheet({ A1: 1, B1: { f: 'SUM(A1:A9)', v: 0 } }), 'volatile-function').length, 0);
});
test('complexity: a very deeply nested formula is Low, a normal one is not', () => {
  const deep = 'IF(A1>1,'.repeat(9) + '1' + ',0)'.repeat(9);
  assert.equal(risksOf(sheet({ A1: 1, B1: { f: deep, v: 0 } }), 'complex-formula').length, 1);
  assert.equal(risksOf(sheet({ A1: 1, B1: { f: 'IF(A1>1,SUM(A1:A9),AVERAGE(A1:A9))', v: 0 } }), 'complex-formula').length, 0);
});
test('unused input: a labelled number nothing reads is Low; used inputs, data tables, and unlabelled numbers are not', () => {
  const res = sheet({ A1: 'Tax rate', B1: 0.2, A2: 'Shipping', B2: 4.5, C1: { f: 'B1*2', v: 0.4 } });
  const r = risksOf(res, 'unused-input');
  assert.equal(r.length, 1);
  assert.match(r[0].title, /Shipping/);
  const table = {};
  for (let i = 1; i <= 30; i++) { table[`A${i}`] = 'row ' + i; table[`B${i}`] = i; }
  assert.equal(risksOf(sheet(table), 'unused-input').length, 0, 'a data table nobody sums is just data');
  assert.equal(risksOf(sheet({ B1: 7 }), 'unused-input').length, 0, 'no label, no claim');
});
test('unreadable formulas are noted as Low rather than crashing', () => {
  const res = sheet({ A1: { f: 'SUM(((', v: 0 } });
  assert.deepEqual(checks(res), ['unreadable-formula']);
});

// ---- scoring and ordering -------------------------------------------------------------------------------------------------------------------------------------
test('risks are sorted worst first, ids are unique, and the health score reflects severity', () => {
  const res = sheet({ ...column(7, { 4: 99 }), D1: 'Rate', E1: 0.2, F1: { f: 'A1*1.07', v: 0 } });
  const order = { high: 0, medium: 1, low: 2 };
  const sevs = res.risks.map((r) => order[r.severity]);
  assert.deepEqual(sevs, [...sevs].sort((a, b) => a - b));
  assert.equal(new Set(res.risks.map((r) => r.id)).size, res.risks.length);
  assert.ok(res.summary.health < 100);
  assert.equal(healthScore([]), 100);
  assert.ok(healthScore(Array(10).fill({ severity: 'high' })) >= 0);
  assert.ok(healthScore([{ severity: 'high' }]) < healthScore([{ severity: 'medium' }]));
  assert.ok(healthScore([{ severity: 'medium' }]) < healthScore([{ severity: 'low' }]));
});
test('a perfectly correct workbook reports nothing at all', () => {
  const cells = { A1: 'Qty', B1: 'Price', C1: 'Total' };
  for (let r = 2; r <= 9; r++) { cells[`A${r}`] = r; cells[`B${r}`] = 2.5; cells[`C${r}`] = { f: `A${r}*B${r}`, v: r * 2.5 }; }
  cells.C10 = { f: 'SUM(C2:C9)', v: 0 };
  assert.deepEqual(sheet(cells).risks, []);
});
