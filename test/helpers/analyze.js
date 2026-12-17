'use strict';
// Test conveniences: analyse a fixture or a workbook built in memory, and look at its risks.

const fs = require('node:fs');
const path = require('node:path');
const { analyzeBuffer } = require('../../src/analyze-file');
const { buildXlsx } = require('./xlsx');

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const cache = new Map();

/** Analyse one of the committed fixtures (cached: they are read-only). */
function fixture(name) {
  if (!cache.has(name)) cache.set(name, analyzeBuffer(fs.readFileSync(path.join(FIXTURES, name)), { name }));
  return cache.get(name);
}

/** Analyse a workbook described with the xlsx writer helper. */
function fromSpec(spec) { return analyzeBuffer(buildXlsx(spec), { name: 'test.xlsx' }); }

/** Shorthand for a single-sheet workbook. */
function sheet(cells, extra = {}) { return fromSpec({ sheets: [{ name: 'S', cells, ...extra.sheet }], ...extra.book }); }

const risksOf = (res, check) => res.risks.filter((r) => r.check === check);
const at = (res, sheetName, range) => res.risks.filter((r) => r.sheet === sheetName && r.range === range);
/** does any risk of this check cover the given cell? */
function covers(res, check, sheetName, r, c) {
  return res.risks.some((x) => x.check === check && x.sheet === sheetName && r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2);
}
const serious = (res) => res.risks.filter((r) => r.severity === 'high' || r.severity === 'medium');

module.exports = { fixture, fromSpec, sheet, risksOf, at, covers, serious, FIXTURES };
