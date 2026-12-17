'use strict';
// The workbook loader: cells, shared/array formulas, names, tables, hidden state, external links, odd files.

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWorkbook, WorkbookError } = require('../src/workbook');
const { buildXlsx, zipFiles, sharedColumn } = require('./helpers/xlsx');
const { fromSpec, sheet } = require('./helpers/analyze');

const load = (spec) => loadWorkbook(buildXlsx(spec));

test('values: numbers, text, booleans, errors, and cached formula results', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: 5, A2: 'hi', A3: true, A4: { f: 'A1*2', v: 10 }, A5: { f: '1/0', v: '#DIV/0!', t: 'e' }, A6: { f: 'A2&"!"', v: 'hi!' } } }] });
  const s = wb.sheets[0];
  assert.deepEqual([s.get(1, 1).k, s.get(1, 1).v], ['n', 5]);
  assert.deepEqual([s.get(2, 1).k, s.get(2, 1).v], ['t', 'hi']);
  assert.deepEqual([s.get(3, 1).k, s.get(3, 1).v], ['b', true]);
  assert.deepEqual([s.get(4, 1).k, s.get(4, 1).v], ['n', 10]);
  assert.equal(s.get(4, 1).g >= 0, true);
  assert.deepEqual([s.get(5, 1).k, s.get(5, 1).v], ['e', '#DIV/0!']);
  assert.deepEqual([s.get(6, 1).k, s.get(6, 1).v], ['t', 'hi!']);
  assert.equal(wb.formulaCount, 3);
});
test('shared formulas expand by shifting relative references (down)', () => {
  const res = sheet({ A1: 1, A2: 2, A3: 3, A4: 4, ...sharedColumn('B', 1, 4, 'A1*2+$A$1') });
  const text = (r) => res.explainer.describe(0, r, 2).a1;
  assert.equal(text(1), '=A1*2+$A$1');
  assert.equal(text(2), '=A2*2+$A$1');
  assert.equal(text(4), '=A4*2+$A$1');
  assert.equal(res.wb.groups.length, 1, 'one shape for the whole column');
});
test('shared formulas expand across (horizontal) and in 2-D', () => {
  const cells = { A1: 1, B1: 2, C1: 3, A2: 4, B2: 5, C2: 6 };
  cells.A4 = { f: 'A1+A2', shared: { ref: 'A4:C4', si: 0 }, v: 5 };
  cells.B4 = { shared: { si: 0 }, v: 7 };
  cells.C4 = { shared: { si: 0 }, v: 9 };
  const res = sheet(cells);
  assert.equal(res.explainer.describe(0, 4, 3).a1, '=C1+C2');
  assert.equal(res.wb.groups.length, 1);
});
test('a shared formula follower that appears before its master still resolves', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { B1: { shared: { si: 3 }, v: 1 }, B2: { f: 'A2*2', shared: { ref: 'B2:B2', si: 3 }, v: 2 } } }] });
  assert.ok(wb.sheets[0].get(1, 2).g >= 0);
  assert.equal(wb.sheets[0].get(1, 2).g, wb.sheets[0].get(2, 2).g);
});
test('different shared groups stay different, identical shapes written separately merge', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { C1: { f: 'A1*B1', v: 0 }, C2: { f: 'A2*B2', v: 0 }, C3: { f: 'A3+B3', v: 0 } } }] });
  assert.equal(wb.groups.length, 2);
  assert.equal(wb.sheets[0].get(1, 3).g, wb.sheets[0].get(2, 3).g);
});
test('array formulas: the master is the formula, the rest of the range are marked as spill cells', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: 1, A2: 2, A3: 3, C1: { f: 'A1:A3*2', array: 'C1:C3', v: 2 }, C2: 4, C3: 6 } }] });
  const s = wb.sheets[0];
  assert.deepEqual(s.get(1, 3).arr, { r2: 3, c2: 3 });
  assert.equal(s.get(2, 3).ghost, true);
  assert.equal(s.get(3, 3).ghost, true);
  assert.equal(wb.formulaCount, 1);
});
test('unparseable formulas are kept (as "bad") and counted, they never crash the loader', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: { f: 'SUM(((', v: 0 }, A2: { f: 'A1+', v: 0 } } }] });
  assert.equal(wb.parseErrors.length, 2);
  assert.equal(wb.groups.every((g) => g.bad), true);
});
test('sheet state: visible, hidden and very hidden; hidden rows and columns', () => {
  const wb = load({ sheets: [
    { name: 'A', cells: { A1: 1 }, hiddenRows: [2, 5], hiddenCols: [[3, 4]] },
    { name: 'B', state: 'hidden', cells: { A1: 1 } },
    { name: 'C', state: 'veryHidden', cells: { A1: 1 } },
  ] });
  assert.deepEqual(wb.sheets.map((s) => s.state), ['visible', 'hidden', 'veryHidden']);
  assert.deepEqual([...wb.sheets[0].hiddenRows], [2, 5]);
  assert.deepEqual(wb.sheets[0].hiddenCols, [[3, 4]]);
  assert.equal(wb.sheets[0].isColHidden(4), true);
  assert.equal(wb.sheets[0].isColHidden(5), false);
});
test('defined names: global and sheet-scoped', () => {
  const wb = load({
    sheets: [{ name: 'A', cells: {} }, { name: 'B', cells: {} }],
    names: [{ name: 'Rate', ref: 'A!$B$1' }, { name: 'Rate', ref: 'B!$B$9', sheet: 1 }, { name: '_xlnm.Print_Area', ref: 'A!$A$1:$B$2', sheet: 0 }],
  });
  assert.equal(wb.names.length, 3);
  assert.deepEqual(wb.names.map((n) => [n.name, n.scope]), [['Rate', null], ['Rate', 1], ['_xlnm.Print_Area', 0]]);
});
test('tables are read with their columns, linked to the right sheet', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: 'Item', B1: 'Qty' }, tables: [{ name: 'Items', ref: 'A1:B5', columns: ['Item', 'Qty'] }] }] });
  assert.equal(wb.tables.length, 1);
  assert.deepEqual([wb.tables[0].name, wb.tables[0].r1, wb.tables[0].c2, wb.tables[0].r2], ['Items', 1, 2, 5]);
  assert.deepEqual(wb.tables[0].columns, ['Item', 'Qty']);
});
test('external links are read with their target file', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: { f: "'[1]Sheet1'!A1*2", v: 0 } } }], externalLinks: [{ target: 'C:\\Finance\\budget 2024.xlsx', sheets: ['Sheet1'] }] });
  assert.equal(wb.externalLinks.length, 1);
  assert.equal(wb.externalLinks[0].target, 'C:\\Finance\\budget 2024.xlsx');
  assert.deepEqual(wb.externalLinks[0].sheets, ['Sheet1']);
});
test('styles: dates and percentages are recognised, everything else is general', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: { v: 45000, s: 1 }, A2: { v: 0.25, s: 2 }, A3: 7 } }] });
  assert.deepEqual(wb.styles, ['general', 'date', 'percent']);
});
test('macros, charts and pivot tables are noticed but never touched', () => {
  const wb = load({ sheets: [{ name: 'S', cells: { A1: 1 } }], extraFiles: { 'xl/vbaProject.bin': 'binary', 'xl/charts/chart1.xml': '<c/>', 'xl/pivotTables/p1.xml': '<p/>' } });
  assert.equal(wb.hasMacros, true);
  assert.equal(wb.hasCharts, true);
  assert.equal(wb.hasPivots, true);
});
test('inline strings, rich text shared strings, and _x000D_ escapes', () => {
  const xlsx = buildXlsx({
    sheets: [{ name: 'S', cells: { A1: { raw: '<c r="A1" t="inlineStr"><is><t>inline</t></is></c>' }, A2: { raw: '<c r="A2" t="s"><v>0</v></c>' }, A3: { raw: '<c r="A3" t="s"><v>1</v></c>' } } }],
    extraFiles: { 'xl/sharedStrings.xml': '<sst xmlns="x"><si><r><t>Rich </t></r><r><rPr><b/></rPr><t>text</t></r><rPh><t>PHONETIC</t></rPh></si><si><t>a_x000D_b</t></si></sst>' },
  });
  const s = loadWorkbook(xlsx).sheets[0];
  assert.equal(s.get(1, 1).v, 'inline');
  assert.equal(s.get(2, 1).v, 'Rich text');
  assert.equal(s.get(3, 1).v, 'a\rb');
});
test('prefixed XML namespaces (x:c, x:row) are understood', () => {
  const xlsx = buildXlsx({
    sheets: [{ name: 'S', cells: {} }],
    extraFiles: { 'xl/worksheets/sheet1.xml': '<x:worksheet xmlns:x="m"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>42</x:v></x:c></x:row></x:sheetData></x:worksheet>' },
  });
  assert.equal(loadWorkbook(xlsx).sheets[0].get(1, 1).v, 42);
});
test('1904 date system is flagged', () => {
  assert.equal(load({ date1904: true, sheets: [{ name: 'S', cells: { A1: 1 } }] }).date1904, true);
});
test('wrong kinds of files give friendly errors, not crashes', () => {
  assert.throws(() => loadWorkbook(zipFiles({ 'hello.txt': 'x' })), WorkbookError);
  assert.throws(() => loadWorkbook(zipFiles({ 'xl/workbook.bin': 'x' })), /xlsb/);
  assert.throws(() => loadWorkbook(zipFiles({ 'content.xml': '<x/>' })), /ods/i);
});
test('analysing a workbook with several sheets that share one formula shape keeps references per sheet', () => {
  const res = fromSpec({ sheets: [
    { name: 'One', cells: { A1: 10, B1: { f: 'A1*2', v: 20 } } },
    { name: 'Two', cells: { A1: 99, B1: { f: 'A1*2', v: 198 } } },
  ] });
  assert.equal(res.wb.groups.length, 1);
  assert.equal(res.wb.sheets[0].get(1, 2).g, res.wb.sheets[1].get(1, 2).g);
  const prec = (si) => res.model.precedentsOfCell(si, 1, 2).map((p) => [p.sh, p.rect.join()]);
  assert.deepEqual(prec(0), [[0, '1,1,1,1']]);
  assert.deepEqual(prec(1), [[1, '1,1,1,1']]);
});
