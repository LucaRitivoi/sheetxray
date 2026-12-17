'use strict';
// Runs every risk check and returns one sorted list (worst first) plus a health score.

const { SEVERITY_RANK } = require('./util');
const { errorRisks } = require('./errors');
const { circularReferences } = require('./cycles');
const { inconsistentFormulas, overwrittenFormulas, totalsMissingRows } = require('./consistency');
const { hardcodedNumbers } = require('./literals');
const { emptyCellReads, externalLinks, textNumbers } = require('./reads');
const { hiddenThings, volatileFunctions, complexFormulas, unusedInputs, unreadableFormulas } = require('./hidden');

function findRisks(model, labeler) {
  const all = [
    ...errorRisks(model),
    ...circularReferences(model),
    ...inconsistentFormulas(model),
    ...overwrittenFormulas(model),
    ...totalsMissingRows(model),
    ...hardcodedNumbers(model),
    ...emptyCellReads(model),
    ...externalLinks(model),
    ...textNumbers(model),
    ...hiddenThings(model),
    ...volatileFunctions(model),
    ...complexFormulas(model),
    ...unusedInputs(model, labeler),
    ...unreadableFormulas(model),
  ];
  // identical ids can only come from the same finding found twice
  const seen = new Set();
  const risks = all.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  risks.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.sheetIndex - b.sheetIndex || a.r1 - b.r1 || a.c1 - b.c1);
  return risks;
}

/** 0-100. Clean files score 100; a handful of real problems pulls it down fast, but never below 0. */
function healthScore(risks) {
  const n = (s) => risks.filter((r) => r.severity === s).length;
  const penalty = Math.min(60, 15 * n('high')) + Math.min(25, 5 * n('medium')) + Math.min(10, n('low'));
  return Math.max(0, 100 - penalty);
}

module.exports = { findRisks, healthScore };
