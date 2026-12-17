'use strict';
// Damaged and hostile workbooks must produce a polite message, never an ugly crash or a hang.
// A seeded mutation fuzz over the XML of real fixtures, plus a few hand-made nasties.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readZip } = require('../src/zip');
const { analyzeBuffer, FriendlyError } = require('../src/analyze-file');
const { zipFiles, buildXlsx } = require('./helpers/xlsx');
const { FIXTURES } = require('./helpers/analyze');

test('seeded fuzz: 600 randomly damaged workbooks are analysed or refused politely', () => {
  let seed = 4242;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const files = ['01-personal-budget-clean.xlsx', '04-gradebook-MISTAKES.xlsx', '05-sales-model-MISTAKES.xlsx', '06-inventory-table-clean.xlsx'];
  const crashes = [];
  let slowest = 0;
  for (const f of files) {
    const z = readZip(fs.readFileSync(path.join(FIXTURES, f)));
    const parts = {};
    for (const n of z.names()) parts[n] = z.text(n);
    const xmlParts = Object.keys(parts).filter((n) => /xl\/(worksheets\/sheet|workbook|sharedStrings|styles|tables)/.test(n));
    for (let i = 0; i < 150; i++) {
      const p = { ...parts };
      const name = xmlParts[Math.floor(rnd() * xmlParts.length)];
      let s = p[name];
      for (let j = 0, k = 1 + Math.floor(rnd() * 4); j < k; j++) {
        const pos = Math.floor(rnd() * s.length), op = rnd();
        if (op < 0.4) s = s.slice(0, pos) + s.slice(pos + 1 + Math.floor(rnd() * 20));
        else if (op < 0.7) s = s.slice(0, pos) + String.fromCharCode(33 + Math.floor(rnd() * 90)) + s.slice(pos);
        else s = s.slice(0, pos) + s.slice(pos, pos + Math.floor(rnd() * 60)) + s.slice(pos);
      }
      p[name] = s;
      const t = Date.now();
      try { analyzeBuffer(zipFiles(p), { name: f }); } catch (e) { if (!(e instanceof FriendlyError)) crashes.push(`${f} ${name}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); }
      slowest = Math.max(slowest, Date.now() - t);
    }
  }
  assert.deepEqual(crashes, []);
  assert.ok(slowest < 2000, `slowest case ${slowest} ms`);
});
test('a formula referencing a sheet that does not exist is handled (and not treated as a circular reference)', () => {
  const res = analyzeBuffer(buildXlsx({ sheets: [{ name: 'S', cells: { A1: { f: 'Gone!A1+1', v: 0 }, A2: { f: "'No such'!B2:C9", v: 0 } } }] }));
  assert.equal(res.risks.some((r) => r.check === 'circular-reference'), false);
});
test('a sheet with no cells, and a workbook with an empty sheet list element, are fine', () => {
  const res = analyzeBuffer(buildXlsx({ sheets: [{ name: 'Empty', cells: {} }] }));
  assert.equal(res.summary.formulaCount, 0);
  assert.deepEqual(res.risks, []);
});
test('very long formulas and very long text are handled', () => {
  const f = Array.from({ length: 800 }, (_, i) => `A${(i % 9) + 1}`).join('+');
  const res = analyzeBuffer(buildXlsx({ sheets: [{ name: 'S', cells: { A1: 'x'.repeat(100000), B1: { f, v: 0 } } }] }));
  assert.equal(res.summary.formulaCount, 1);
});
test('a mutual reference between many cells does not hang the cycle search', () => {
  const cells = {};
  for (let r = 1; r <= 300; r++) cells[`A${r}`] = { f: `SUM(B1:B300)`, v: 0 };
  for (let r = 1; r <= 300; r++) cells[`B${r}`] = { f: `SUM(A1:A300)`, v: 0 };
  const t = Date.now();
  const res = analyzeBuffer(buildXlsx({ sheets: [{ name: 'S', cells }] }));
  assert.ok(Date.now() - t < 5000);
  assert.ok(res.risks.some((r) => r.check === 'circular-reference'));
});
