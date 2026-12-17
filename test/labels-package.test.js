'use strict';
// Labels prefer the header directly above a column of values (not a title higher up), and the package entry
// point (package.json "main") really exists and works.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, sheet } = require('./helpers/analyze');

test('labels: 04-gradebook student names are labelled by the "Student" header, not the sheet title', () => {
  const res = fixture('04-gradebook-MISTAKES.xlsx');
  assert.equal(res.labeler.rect(0, 4, 28, 1, 1), 'Student');
  const names = res.model.sheetBlocks[0].find((b) => b.c1 === 1 && b.r1 === 4);
  assert.equal(res.labeler.block(names), 'Student');
});

test('labels: a title above an empty row is not the header of the data below it', () => {
  const res = sheet({ A1: 'Quarterly Report 2024', A3: 'Region', A4: 'East', A5: 'West', B3: 'Sales', B4: 10, B5: 20, B6: { f: 'SUM(B4:B5)', v: 30 } });
  assert.equal(res.labeler.rect(0, 4, 5, 1, 1), 'Region');
  assert.equal(res.labeler.rect(0, 4, 5, 2, 2), 'Sales');
});

test('labels: with no header directly above, a lone title is not borrowed (the address is shown instead)', () => {
  const res = sheet({ A1: 'Quarterly Report 2024', A3: 5, A4: 6, A5: { f: 'A3+A4', v: 11 } });
  assert.equal(res.labeler.rect(0, 3, 4, 1, 1), null);
});

test('labels: a header still names its numbers when the numbers have a blank row inside', () => {
  const res = sheet({ A1: 'Sales', A2: 10, A3: 20, A5: 30, A6: { f: 'SUM(A2:A5)', v: 60 } });
  assert.equal(res.labeler.cell(0, 5, 1), 'Sales');
});

test('package: "main" points at a real file and it exports the public functions', () => {
  const pkg = require('../package.json');
  assert.ok(fs.existsSync(path.join(__dirname, '..', pkg.main)), `${pkg.main} exists`);
  const api = require('..');
  for (const f of ['analyzeFile', 'analyzeBuffer', 'toJson']) assert.equal(typeof api[f], 'function', f);
  assert.equal(api.version, pkg.version);
  const res = api.analyzeFile(path.join(__dirname, 'fixtures', '02-personal-budget-MISTAKES.xlsx'));
  assert.equal(res.summary.risks.high, 4);
  assert.equal(api.toJson(res).summary.risks.high, 4);
});
