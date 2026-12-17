'use strict';
// One call that does the whole analysis: bytes -> workbook -> graph -> labels -> risks.
// Everything the scan command and the HUD need hangs off the returned object.

const { loadWorkbook, WorkbookError } = require('./workbook');
const { ZipError } = require('./zip');
const { buildModel } = require('./graph');
const { makeLabeler } = require('./labels');
const { makeExplainer } = require('./explain');
const { findRisks, healthScore } = require('./risks');
const { readWorkbookFile, FriendlyError } = require('./open-file');

function analyzeBuffer(buffer, meta = {}) {
  const t0 = Date.now();
  let wb;
  try { wb = loadWorkbook(buffer); } catch (e) {
    if (e instanceof ZipError || e instanceof WorkbookError) throw new FriendlyError(e.message);
    throw new FriendlyError(`This workbook is damaged or uses something sheetxray cannot read yet (${e.message}). If Excel opens it fine, please report it so it can be supported.`);
  }
  const t1 = Date.now();
  let model, labeler;
  try { model = buildModel(wb); labeler = makeLabeler(model); } catch (e) {
    throw new FriendlyError(`sheetxray could not map this workbook (${e.message}). If Excel opens it fine, please report it so it can be supported.`);
  }
  const t2 = Date.now();
  let risks;
  try { risks = findRisks(model, labeler); } catch (e) {
    throw new FriendlyError(`sheetxray could not check this workbook for risks (${e.message}). If Excel opens it fine, please report it so it can be supported.`);
  }
  const explainer = makeExplainer(model, labeler);
  const t3 = Date.now();
  const count = (s) => risks.filter((r) => r.severity === s).length;
  const summary = {
    file: meta.name || '(workbook)',
    sizeBytes: buffer.length,
    sheets: wb.sheets.map((sh) => ({
      name: sh.name, index: sh.index, state: sh.state,
      formulas: [...sh.cells.values()].reduce((n, c) => n + (c.g >= 0 && !c.ghost ? 1 : 0), 0),
      blocks: model.sheetBlocks[sh.index].filter((b) => b.kind !== 'const').length,
      inputs: model.sheetBlocks[sh.index].filter((b) => b.kind === 'const' && b.role === 'input').length,
      range: sh.maxR ? { r1: sh.minR, c1: sh.minC, r2: sh.maxR, c2: sh.maxC } : null,
    })),
    formulaCount: wb.formulaCount,
    blockCount: model.blocks.filter((b) => b.kind !== 'const').length,
    inputBlockCount: model.blocks.filter((b) => b.kind === 'const' && b.role === 'input').length,
    names: wb.names.filter((n) => !n.name.startsWith('_xlnm.')).length,
    tables: wb.tables.length,
    externalLinks: wb.externalLinks.length,
    hasMacros: wb.hasMacros, hasCharts: wb.hasCharts, hasPivots: wb.hasPivots,
    parseErrors: wb.parseErrors.length,
    risks: { high: count('high'), medium: count('medium'), low: count('low') },
    health: healthScore(risks),
    timings: { readMs: t1 - t0, graphMs: t2 - t1, risksMs: t3 - t2, totalMs: t3 - t0 },
    readFromCopy: !!meta.readFromCopy,
    openInExcel: !!meta.openInExcel,
  };
  return { wb, model, labeler, explainer, risks, summary, sourcePath: meta.path || null }; // sourcePath: the original file, never a temp copy
}

function analyzeFile(file, opts) {
  const f = readWorkbookFile(file, opts);
  return analyzeBuffer(f.buffer, f);
}

module.exports = { analyzeBuffer, analyzeFile, FriendlyError };
