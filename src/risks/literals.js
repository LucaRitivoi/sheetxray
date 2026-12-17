'use strict';
// Hardcoded numbers buried in formulas (=B5*1.07). Reported once per block, not once per cell.
// Deliberately forgiving: obvious constants and "setting" arguments (rounding digits, lookup column
// numbers, match types ...) are not business assumptions, so they are never flagged.

const { makeRisk, formulaText } = require('./util');

// numbers that are almost never a hidden assumption
const OBVIOUS = new Set([0, 1, -1, 2, 0.5, 7, 12, 24, 52, 60, 100, 365, 1000]);

// function -> argument positions (0-based) that are settings, not data
const SETTING_ARGS = {
  ROUND: [1], ROUNDUP: [1], ROUNDDOWN: [1], TRUNC: [1], CEILING: [1], FLOOR: [1], MROUND: [1],
  VLOOKUP: [2, 3], HLOOKUP: [2, 3], MATCH: [2], XMATCH: [2, 3], XLOOKUP: [3, 4, 5], LOOKUP: [],
  INDEX: [1, 2, 3], OFFSET: [1, 2, 3, 4], LARGE: [1], SMALL: [1], RANK: [2], PERCENTILE: [1], QUARTILE: [1],
  MOD: [1], CHOOSE: [0], DATE: [0, 1, 2], EDATE: [1], EOMONTH: [1], TIME: [0, 1, 2], WEEKDAY: [1],
  LEFT: [1], RIGHT: [1], MID: [1, 2], SUBSTITUTE: [3], FIND: [2], SEARCH: [2], REPT: [1],
  SUBTOTAL: [0], AGGREGATE: [0, 1], ROW: [0], COLUMN: [0], SEQUENCE: [0, 1, 2, 3], SORT: [1, 2], TEXT: [],
  COUNTIF: [], DATEDIF: [], IFERROR: [], ISNUMBER: [], STDEV: [], SUMIF: [],
};

function isHardcoded(lit) {
  if (lit.parent === 'arr') return false; // an array constant {1,2,3} is data on purpose
  if (OBVIOUS.has(lit.value)) return false;
  if (lit.fn && (SETTING_ARGS[lit.fn] || []).includes(lit.argIdx)) return false;
  return true;
}

function hardcodedNumbers(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const g = wb.groups[b.g];
    if (!g.info || g.info.pureConstant) continue; // a formula like =1500 has no references to point at
    const seen = new Set();
    for (const lit of g.info.literals) {
      if (!isHardcoded(lit) || seen.has(lit.raw)) continue;
      seen.add(lit.raw);
      const cell = wb.sheets[b.sheet].get(b.r1, b.c1);
      out.push(makeRisk(model, {
        check: 'hardcoded-number', severity: 'medium', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count, key: lit.raw,
        title: `Hardcoded number ${lit.raw} inside a formula`,
        what: `${formulaText(model, cell)} has the number ${lit.raw} typed straight into it${b.count > 1 ? ` (the same in all ${b.count} cells of this block)` : ''}.`,
        why: 'Assumptions like rates and thresholds should live in their own labelled cell. Typed into a formula, the number is invisible, easy to forget, and has to be fixed in every copy when it changes.',
      }));
    }
  }
  return out;
}

module.exports = { hardcodedNumbers, isHardcoded };
