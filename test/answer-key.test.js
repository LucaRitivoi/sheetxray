'use strict';
// One test per row of test/fixtures/ANSWER-KEY.md: every planted mistake is found, the "must not flag"
// items are left alone, and the clean files get no High or Medium risks.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, risksOf, covers, serious } = require('./helpers/analyze');
const { addr } = require('../src/addr');

const sev = (res, check, sheet, r, c) => res.risks.find((x) => x.check === check && x.sheet === sheet && r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2);
const col = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

test('01 clean budget: no High or Medium risks', () => {
  const res = fixture('01-personal-budget-clean.xlsx');
  assert.deepEqual(serious(res).map((r) => r.title), []);
});
test('01 must not flag the 0 in IF(B8=0,0,...) or the real input Settings!$B$3', () => {
  const res = fixture('01-personal-budget-clean.xlsx');
  assert.equal(risksOf(res, 'hardcoded-number').length, 0, 'no hardcoded numbers at all');
  assert.equal(covers(res, 'unused-input', 'Settings', 3, 2), false, 'Settings!B3 is used in row 26');
  assert.equal(covers(res, 'empty-cell-read', 'Settings', 3, 2), false);
  assert.equal(res.risks.length, 0, 'a clean file has nothing at all to report');
});

test('02 #1 Budget!E21 =SUM(E11:E19) misses Misc: inconsistent formula AND total misses rows (High)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  assert.equal(sev(res, 'inconsistent-formula', 'Budget', 21, col('E')).severity, 'high');
  const t = sev(res, 'total-misses-rows', 'Budget', 21, col('E'));
  assert.equal(t.severity, 'high');
  assert.match(t.what, /E20/);
});
test('02 #2 Budget!H23 typed number 412 where formulas belong (High)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const r = sev(res, 'overwritten-formula', 'Budget', 23, col('H'));
  assert.equal(r.severity, 'high');
  assert.match(r.what, /412/);
});
test('02 #3 Budget!M24 shows #DIV/0! (High)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const r = sev(res, 'error-value', 'Budget', 24, col('M'));
  assert.equal(r.severity, 'high');
  assert.match(r.title, /#DIV\/0!/);
});
test('02 #4 Budget!G13 text "315" that the SUM ignores (Medium)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const r = sev(res, 'number-as-text', 'Budget', 13, col('G'));
  assert.equal(r.severity, 'medium');
  assert.match(r.what, /315/);
});
test('02 #5 Budget!B25:M25 compares with the EMPTY cell Settings!B4 (Medium)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const r = sev(res, 'empty-cell-read', 'Budget', 25, col('B'));
  assert.equal(r.severity, 'medium');
  assert.equal(r.range, 'B25:M25');
  assert.match(r.title, /Settings!B4/);
});
test('02 #6 Budget!B26:M26 =B8*0.0725 hardcoded, reported once for the whole row (Medium)', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const all = risksOf(res, 'hardcoded-number');
  assert.equal(all.length, 1, 'one risk for the whole row, not twelve');
  assert.equal(all[0].severity, 'medium');
  assert.equal(all[0].range, 'B26:M26');
  assert.match(all[0].title, /0\.0725/);
});

test('03 clean loan: no High or Medium risks', () => {
  assert.deepEqual(serious(fixture('03-loan-amortization-clean.xlsx')).map((r) => r.title), []);
});
test('03 must not flag the 1 in =A2+1 or the 2 in ROUND(...,2)', () => {
  const res = fixture('03-loan-amortization-clean.xlsx');
  assert.equal(risksOf(res, 'hardcoded-number').length, 0);
});
test('03 shared formulas expand and names appear in explanations (Interest = Begin balance × AnnualRate / PerYear)', () => {
  const res = fixture('03-loan-amortization-clean.xlsx');
  const sh = res.wb.sheets.findIndex((s) => s.name === 'Schedule');
  const interest = [...res.wb.sheets[sh].cells.values()].find((c) => c.g >= 0 && /AnnualRate/.test(res.wb.groups[c.g].key));
  const d = res.explainer.describe(sh, interest.r, interest.c);
  assert.match(d.a1, /AnnualRate\/PerYear/);
  assert.match(d.english, /AnnualRate/);
  assert.match(d.english, /PerYear/);
  assert.equal(res.wb.sheets[sh].cells.size > 2800, true);
});
test('03 cross-sheet flow Inputs -> Schedule -> Summary', () => {
  const res = fixture('03-loan-amortization-clean.xlsx');
  const name = (i) => res.wb.sheets[i].name;
  const edges = res.model.sheetEdges().map((e) => `${name(e.from)}>${name(e.to)}`);
  assert.ok(edges.includes('Inputs>Schedule'), edges.join());
  assert.ok(edges.includes('Schedule>Summary'), edges.join());
});

test('04 #1 Grades!M12 =AVERAGE(B12:F12) skips HW6: inconsistent formula (High)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  const r = sev(res, 'inconsistent-formula', 'Grades', 12, col('M'));
  assert.equal(r.severity, 'high');
  assert.match(r.what, /B12:F12/);
});
test('04 #2 Grades!O18 hardcoded 0.3: inconsistent formula (High) + hardcoded number (Medium)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  assert.equal(sev(res, 'inconsistent-formula', 'Grades', 18, col('O')).severity, 'high');
  const h = sev(res, 'hardcoded-number', 'Grades', 18, col('O'));
  assert.equal(h.severity, 'medium');
  assert.match(h.title, /0\.3/);
});
test('04 #3 Grades!M30:O30 class averages miss the last student: total misses rows (High)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  for (const c of ['M', 'N', 'O']) assert.equal(sev(res, 'total-misses-rows', 'Grades', 30, col(c)).severity, 'high', c);
  assert.equal(risksOf(res, 'total-misses-rows').length, 1, 'only that one: the row averages next to quiz columns are fine');
});
test('04 #4 Weights sheet is very hidden and holds the weights (Low info)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  const r = risksOf(res, 'very-hidden-sheet')[0];
  assert.equal(r.severity, 'low');
  assert.equal(r.sheet, 'Weights');
  assert.equal(res.wb.sheets.find((s) => s.name === 'Weights').state, 'veryHidden');
});
test('04 #5 Grades row 31 hidden with a formula; the 90 may be flagged (Low info)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  const r = risksOf(res, 'hidden-row')[0];
  assert.equal(r.severity, 'low');
  assert.equal(r.r1, 31);
});
test('04 #6 Grades!B34 _xlfn.XLOOKUP displays as XLOOKUP and is explained, not an error', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  const gi = res.wb.sheets.findIndex((s) => s.name === 'Grades');
  const d = res.explainer.describe(gi, 34, 2);
  assert.match(d.a1, /^=XLOOKUP\(/);
  assert.doesNotMatch(d.a1, /_xlfn/);
  assert.match(d.english, /looks up/i);
  assert.doesNotMatch(d.english, /uses `XLOOKUP`/);
  assert.equal(res.risks.some((r) => r.r1 <= 34 && r.r2 >= 34 && r.sheet === 'Grades' && r.severity !== 'low'), false);
});
test('04 must not flag the 2 and TRUE in VLOOKUP(...,2,TRUE) or the 0 in MATCH(...,0)', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  const lits = risksOf(res, 'hardcoded-number').map((r) => r.title).sort();
  assert.deepEqual(lits, ['Hardcoded number 0.3 inside a formula', 'Hardcoded number 90 inside a formula']);
});
test('04 Theo (row 27) with only one homework score is not an error', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  assert.equal(res.risks.some((r) => r.sheet === 'Grades' && r.r1 <= 27 && r.r2 >= 27 && r.severity !== 'low'), false);
});

test('05 #1 Q3!E7 uses Assumptions!$B$5 instead of $B$4: inconsistent formula (High)', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const r = sev(res, 'inconsistent-formula', 'Q3', 7, col('E'));
  assert.equal(r.severity, 'high');
  assert.match(r.what, /B\$5/);
});
test('05 #2 Summary!B10:E13 bonus <-> net income: circular reference (High)', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const r = risksOf(res, 'circular-reference');
  assert.equal(r.length, 1);
  assert.equal(r[0].severity, 'high');
  assert.equal(r[0].sheet, 'Summary');
  assert.equal(r[0].range, 'B10:E13');
});
test('05 #3 Summary!B17 INDIRECT is a volatile function (Low)', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const r = sev(res, 'volatile-function', 'Summary', 17, 2);
  assert.equal(r.severity, 'low');
  assert.match(r.title, /INDIRECT/);
});
test('05 #4 Assumptions!B8 shipping cost is never used (Low info)', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const r = sev(res, 'unused-input', 'Assumptions', 8, 2);
  assert.equal(r.severity, 'low');
  assert.match(r.title, /Shipping cost per unit/);
});
test('05 #5 Assumptions!B3 price increase is never used (Low info)', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const r = sev(res, 'unused-input', 'Assumptions', 3, 2);
  assert.equal(r.severity, 'low');
  assert.match(r.title, /Price increase per year/);
});
test('05 the workbook map: Prices + Assumptions -> Q1 -> Q2 -> Q3 -> Q4 -> Summary', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const n = (i) => res.wb.sheets[i].name;
  const e = new Set(res.model.sheetEdges().map((x) => `${n(x.from)}>${n(x.to)}`));
  for (const want of ['Prices>Q1', 'Assumptions>Q1', 'Q1>Q2', 'Q2>Q3', 'Q3>Q4', 'Q1>Summary', 'Q4>Summary']) assert.ok(e.has(want), `${want} in ${[...e].join()}`);
});
test('05 the 3D reference SUM(Q1:Q4!C10) in Summary!B15 reads all four quarter sheets', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const si = res.wb.sheets.findIndex((s) => s.name === 'Summary');
  const prec = res.model.precedentsOfCell(si, 15, 2);
  assert.deepEqual(prec.map((p) => res.wb.sheets[p.sh].name).sort(), ['Q1', 'Q2', 'Q3', 'Q4']);
  assert.ok(prec.every((p) => p.rect[0] === 10 && p.rect[2] === 3));
});
test('05 quarter-over-quarter: Q2!C4 reads Q1!C4', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  const q2 = res.wb.sheets.findIndex((s) => s.name === 'Q2');
  const prec = res.model.precedentsOfCell(q2, 4, 3).map((p) => `${res.wb.sheets[p.sh].name}!${addr(p.rect[0], p.rect[2])}`);
  assert.ok(prec.includes('Q1!C4'), prec.join());
});
test('05 no other High/Medium risks beyond the two planted High ones', () => {
  const res = fixture('05-sales-model-MISTAKES.xlsx');
  assert.deepEqual(serious(res).map((r) => r.check).sort(), ['circular-reference', 'inconsistent-formula']);
});

test('06 clean inventory table: no High or Medium risks', () => {
  assert.deepEqual(serious(fixture('06-inventory-table-clean.xlsx')).map((r) => r.title), []);
});
test('06 structured references resolve and are labelled with column names', () => {
  const res = fixture('06-inventory-table-clean.xlsx');
  assert.equal(res.wb.tables[0].name, 'Inventory');
  const si = res.wb.sheets.findIndex((s) => s.name === 'Stock');
  const row = [...res.wb.sheets[si].cells.values()].find((c) => c.g >= 0 && /#This Row/.test(res.wb.groups[c.g].key) && /Qty/.test(res.wb.groups[c.g].key) && /\*/.test(res.wb.groups[c.g].key));
  const d = res.explainer.describe(si, row.r, row.c);
  assert.match(d.english, /\*\*Qty\*\*/);
  assert.match(d.english, /\*\*Unit cost\*\*/);
  const prec = res.model.precedentsOfCell(si, row.r, row.c);
  assert.equal(prec.length >= 2, true);
  assert.ok(prec.every((p) => p.rect[0] === row.r), 'this-row references stay on the same row');
});
test('06 Reorder_Level name resolves to its cell', () => {
  const res = fixture('06-inventory-table-clean.xlsx');
  const si = res.wb.sheets.findIndex((s) => s.name === 'Stock');
  const c = [...res.wb.sheets[si].cells.values()].find((x) => x.g >= 0 && /Reorder_Level/.test(res.wb.groups[x.g].key));
  const prec = res.model.precedentsOfCell(si, c.r, c.c);
  assert.ok(prec.some((p) => res.wb.sheets[p.sh].name === 'Summary' && p.rect[0] === 1 && p.rect[2] === 2));
});

test('07 big model: no High or Medium risks', () => {
  assert.deepEqual(serious(fixture('07-big-model-200k-formulas.xlsx')).map((r) => r.title), []);
});
test('07 speed: 200,000 formulas analysed well inside the 15 second target', () => {
  const res = fixture('07-big-model-200k-formulas.xlsx');
  assert.equal(res.summary.formulaCount, 200010);
  assert.ok(res.summary.timings.totalMs < 15000, `took ${res.summary.timings.totalMs} ms`);
});
test('07 block grouping: 200,000 formulas become a handful of blocks', () => {
  const res = fixture('07-big-model-200k-formulas.xlsx');
  assert.ok(res.summary.blockCount <= 10, `${res.summary.blockCount} blocks`);
});
test('07 running total (a block that reads its own previous cell) is not a circular reference', () => {
  assert.equal(risksOf(fixture('07-big-model-200k-formulas.xlsx'), 'circular-reference').length, 0);
});
