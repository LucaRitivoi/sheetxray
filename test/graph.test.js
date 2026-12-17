'use strict';
// Blocks, roles, and precedent / dependent queries, plus labels and the plain-English explainer.

const test = require('node:test');
const assert = require('node:assert/strict');
const { sheet, fromSpec } = require('./helpers/analyze');
const { sharedColumn } = require('./helpers/xlsx');
const { solveDim } = require('../src/graph');

const blocksOf = (res, kind) => res.model.blocks.filter((b) => !kind || b.kind === kind).map((b) => `${b.kind}:${b.r1},${b.c1}-${b.r2},${b.c2}`).sort();

test('a column of identical formulas is one block', () => {
  const res = sheet({ A1: 1, A2: 2, A3: 3, ...sharedColumn('B', 1, 3, 'A1*2') });
  assert.deepEqual(blocksOf(res, 'formula'), ['formula:1,2-3,2']);
});
test('a row of identical formulas is one block, and rows of them merge into a rectangle', () => {
  const cells = {};
  for (const c of 'ABC') for (const r of [1, 2]) cells[`${c}${r}`] = 5;
  for (const [i, c] of ['D', 'E', 'F'].entries()) for (const r of [1, 2]) cells[`${c}${r}`] = { f: `${'ABC'[i]}${r}*2`, v: 10 };
  const res = sheet(cells);
  assert.deepEqual(blocksOf(res, 'formula'), ['formula:1,4-2,6']);
});
test('one different cell splits a run into pieces (that is how outliers become visible)', () => {
  const cells = {};
  for (let r = 1; r <= 5; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: r === 3 ? `A${r}*3` : `A${r}*2`, v: 0 }; }
  const res = sheet(cells);
  assert.deepEqual(blocksOf(res, 'formula'), ['formula:1,2-2,2', 'formula:3,2-3,2', 'formula:4,2-5,2']);
});
test('roles: input, calculation, output, unused', () => {
  const res = sheet({ A1: 'Rate', B1: 0.1, A2: 'Spare', B2: 99, A3: 'Qty', B3: 5, C3: { f: 'B3*B1', v: 0.5 }, D3: { f: 'C3+1', v: 1.5 } });
  const role = (r, c) => res.model.blockAt(0, r, c).role;
  assert.equal(role(1, 2), 'input');
  assert.equal(role(3, 2), 'input');
  assert.equal(role(2, 2), 'unused');
  assert.equal(role(3, 3), 'calc');
  assert.equal(role(3, 4), 'output');
});
test('inputs that are read are separated from inputs nobody reads, even in one column', () => {
  const res = sheet({ B1: 1, B2: 2, B3: 3, C1: { f: 'B1+B3', v: 4 } });
  assert.deepEqual(blocksOf(res, 'const'), ['const:1,2-1,2', 'const:2,2-2,2', 'const:3,2-3,2']);
  assert.deepEqual([1, 2, 3].map((r) => res.model.blockAt(0, r, 2).role), ['input', 'unused', 'input']);
});
test('text labels are not nodes, but text that a formula reads is', () => {
  const res = sheet({ A1: 'Label', A2: 'key', B2: { f: 'A2&"x"', v: 'keyx' } });
  assert.equal(res.model.blockAt(0, 1, 1), null);
  assert.equal(res.model.blockAt(0, 2, 1).role, 'input');
});
test('edges between blocks, and self loops for running totals', () => {
  const cells = { A1: 1, A2: 2, A3: 3, B1: { f: 'A1', v: 1 } };
  for (let r = 2; r <= 3; r++) cells[`B${r}`] = { f: `B${r - 1}+A${r}`, v: 0 };
  const res = sheet(cells);
  const running = res.model.blockAt(0, 2, 2);
  assert.equal(running.selfLoop, true);
  assert.equal(res.model.blockAt(0, 1, 2).readBy.has(running.id), true);
});
test('dependents of a cell: exact for relative references', () => {
  const cells = {};
  for (let r = 1; r <= 5; r++) { cells[`A${r}`] = r; cells[`B${r}`] = { f: `A${r}*2`, v: 0 }; }
  const res = sheet(cells);
  const d = res.model.dependentsOfRect(0, 3, 3, 1, 1);
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].rect, [3, 3, 2, 2], 'only B3 reads A3');
});
test('dependents of a cell: absolute references feed every cell of the block', () => {
  const cells = { A1: 0.5 };
  for (let r = 2; r <= 5; r++) { cells[`B${r}`] = r; cells[`C${r}`] = { f: `B${r}*$A$1`, v: 0 }; }
  const res = sheet(cells);
  const d = res.model.dependentsOfRect(0, 1, 1, 1, 1);
  assert.deepEqual(d[0].rect, [2, 5, 3, 3]);
});
test('dependents of a cell: ranges (running window and growing sums)', () => {
  const cells = {};
  for (let r = 1; r <= 6; r++) cells[`A${r}`] = r;
  for (let r = 3; r <= 6; r++) cells[`B${r}`] = { f: `SUM(A${r - 2}:A${r})`, v: 0 };
  cells.C1 = { f: 'SUM($A$1:A1)', v: 0 };
  const res = sheet(cells);
  const d = res.model.dependentsOfRect(0, 4, 4, 1, 1).find((x) => x.block.c1 === 2);
  assert.deepEqual(d.rect, [4, 6, 2, 2], 'A4 feeds the windows ending at rows 4, 5 and 6');
});
test('solveDim handles constant, shifting and growing ranges', () => {
  assert.deepEqual(solveDim(1, 10, false, 0, false, 0, 5, 5), [5, 5]);
  assert.deepEqual(solveDim(1, 10, true, 3, true, 7, 5, 5), [1, 10]);
  assert.equal(solveDim(1, 10, true, 3, true, 7, 8, 9), null);
  assert.deepEqual(solveDim(1, 10, true, 1, false, 0, 4, 4), [4, 10]);
});
test('precedents list what a cell reads, with the right sheets and rectangles', () => {
  const res = fromSpec({ sheets: [
    { name: 'In', cells: { A1: 3, B1: 4 } },
    { name: 'Out', cells: { A1: { f: 'SUM(In!A1:B1)+A2', v: 7 }, A2: 0 } },
  ] });
  const p = res.model.precedentsOfCell(1, 1, 1).map((x) => `${x.sh}:${x.rect.join(',')}`);
  assert.deepEqual(p, ['0:1,1,1,2', '1:2,2,1,1']);
});
test('named ranges and defined names resolve to their cells', () => {
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: 0.2, B1: 100, C1: { f: 'B1*Tax', v: 20 } } }], names: [{ name: 'Tax', ref: 'S!$A$1' }] });
  const p = res.model.precedentsOfCell(0, 1, 3).map((x) => x.rect.join(','));
  assert.deepEqual(p, ['1,1,2,2', '1,1,1,1']);
  assert.equal(res.model.blockAt(0, 1, 1).role, 'input');
});
test('array formulas become one block covering their range', () => {
  const res = sheet({ A1: 1, A2: 2, B1: { f: 'A1:A2*2', array: 'B1:B2', v: 2 }, B2: 4, C1: { f: 'SUM(B1:B2)', v: 6 } });
  const b = res.model.blockAt(0, 2, 2);
  assert.equal(b.kind, 'array');
  assert.equal(b, res.model.blockAt(0, 1, 2));
  assert.equal(b.readBy.size, 1, 'the SUM reads the spilled cells');
});
test('sheet edges count how many formulas cross from sheet to sheet', () => {
  const res = fromSpec({ sheets: [
    { name: 'A', cells: { A1: 1, A2: 2 } },
    { name: 'B', cells: { A1: { f: 'A!A1', v: 1 }, A2: { f: 'A!A2', v: 2 }, B1: { f: 'A1', v: 1 } } },
  ] });
  assert.deepEqual(res.model.sheetEdges(), [{ from: 0, to: 1, count: 2 }]);
});

// ---- labels -----------------------------------------------------------------------------------
test('labels: row text plus column header, joined with a dot', () => {
  const res = sheet({ A1: 'Item', B1: 'Jan', C1: 'Feb', A2: 'Rent', B2: 100, C2: 100, A3: 'Food', B3: 50, C3: 60 });
  assert.equal(res.labeler.cell(0, 3, 3), 'Food · Feb');
  assert.equal(res.labeler.cell(0, 2, 2), 'Rent · Jan');
});
test('labels: a defined name wins', () => {
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: 'Tax rate', B1: 0.2 } }], names: [{ name: 'TaxRate', ref: 'S!$B$1' }] });
  assert.equal(res.labeler.cell(0, 1, 2), 'TaxRate');
});
test('labels are conservative: numbers are not labels, and no label means no label', () => {
  const res = sheet({ A1: 2024, B1: 5, A2: 7, B2: 8 });
  assert.equal(res.labeler.cell(0, 2, 2), null);
  const res2 = sheet({ B5: 1 });
  assert.equal(res2.labeler.cell(0, 5, 2), null);
});
test('labels: a header further up a column is found, a label past a big gap is not', () => {
  const cells = { A1: 'Amounts' };
  for (let r = 2; r <= 30; r++) cells[`A${r}`] = r;
  cells.A40 = 5;
  const res = sheet(cells);
  assert.equal(res.labeler.cell(0, 30, 1), 'Amounts');
  assert.equal(res.labeler.cell(0, 40, 1), null);
});
test('labels for blocks: a column block takes the header, a row block takes the row label', () => {
  const res = sheet({ A1: 'Name', B1: 'Pts', A2: 'Ann', B2: 1, A3: 'Bob', B3: 2, C1: 'Double', C2: { f: 'B2*2', v: 2 }, C3: { f: 'B3*2', v: 4 } });
  assert.equal(res.labeler.block(res.model.blockAt(0, 2, 3)), 'Double');
});

// ---- explanations ------------------------------------------------------------------------------
const explain = (cells, r, c) => sheet(cells).explainer.describe(0, r, c);

test('explain: the example from the spec, word for word', () => {
  const d = explain({ A1: 'Units Sold', B1: 'Price', A2: 120, B2: 10, C2: { f: 'IF(A2>100,B2*0.9,B2)', v: 9 } }, 2, 3);
  assert.equal(d.english, 'If **Units Sold** is more than 100, **Price** × 0.9, otherwise **Price**.');
  assert.equal(d.a1, '=IF(A2>100,B2*0.9,B2)');
});
test('explain: unknown functions fall back to "uses NAME(…)"', () => {
  const d = explain({ A1: 5, B1: { f: 'FANCYFUNC(A1,2)', v: 1 } }, 1, 2);
  assert.match(d.english, /^Uses `FANCYFUNC`\(/);
});
test('explain: many common functions read as plain English', () => {
  const cases = [
    ['SUM(A1:A3)', /the total of/i], ['AVERAGE(A1:A3)', /average/], ['ROUND(A1,2)', /rounded to 2 decimal places/], ['IFERROR(A1,0)', /if that is an error/],
    ['VLOOKUP(A1,A1:B3,2,FALSE)', /exact match/], ['VLOOKUP(A1,A1:B3,2,TRUE)', /closest match/], ['COUNTIF(A1:A3,">1")', /how many of/],
    ['SUMIFS(A1:A3,B1:B3,"x")', /where/], ['INDEX(A1:A3,MATCH(A1,A1:A3,0))', /position of/], ['MAX(A1:A3)-MIN(A1:A3)', /largest of/],
    ['A1^2', /squared/], ['A1/B1', /÷/], ['A1&" x"', /joined with/], ['NOW()', /current date and time/], ['PMT(0.01,12,A1)', /regular payment/],
    ['AND(A1>1,B1<2)', /all of these are true/], ['TODAY()', /changes every day/], ['A1%', /%/],
  ];
  for (const [f, re] of cases) {
    const d = explain({ A1: 5, B1: 6, A2: 7, A3: 8, C1: { f, v: 1 } }, 1, 3);
    assert.match(d.english, new RegExp(re.source, 'i'), f);
  }
});
test('explain: a pretty-printed version breaks long formulas into indented lines, short ones stay on one line', () => {
  const long = 'IF(AND(A1>1,B1<2),SUM(A1:A3)*0.15+AVERAGE(B1:B3)*0.25,IF(A1=0,MAX(A1:A3)-MIN(A1:A3),VLOOKUP(A1,A1:B3,2,FALSE)))';
  const d = explain({ A1: 5, B1: 6, A2: 7, A3: 8, C1: { f: long, v: 1 } }, 1, 3);
  assert.ok(d.lines.length > 4);
  assert.ok(d.lines.some((l) => l.ind >= 2));
  assert.equal(explain({ A1: 1, B1: { f: 'A1+1', v: 2 } }, 1, 2).lines.length, 1);
  const text = d.lines.map((l) => l.toks.map((t) => t.t).join('')).join('');
  assert.ok(text.includes('VLOOKUP'));
});
test('explain: reference tokens carry both the label and the address (label first, address second)', () => {
  const d = explain({ A1: 'Price', A2: 5, B2: { f: 'A2*2', v: 10 } }, 2, 2);
  const ref = d.lines[0].toks.find((t) => t.k === 'ref');
  assert.equal(ref.label, 'Price');
  assert.equal(ref.addr, 'A2');
});
test('explain: cell text can never inject markup through labels (markers only; escaping happens in the HUD)', () => {
  const d = explain({ A1: '<script>alert(1)</script>', A2: 5, B2: { f: 'A2*2', v: 10 } }, 2, 2);
  assert.match(d.english, /<script>/, 'the text is data, kept verbatim for the HUD to escape');
});
