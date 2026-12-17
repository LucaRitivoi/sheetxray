'use strict';
// Low-severity "good to know" findings: hidden things that hold formulas or inputs, volatile functions,
// very complex formulas, inputs nobody reads, and formulas sheetxray could not parse.

const { makeRisk, formulaText } = require('./util');
const { addr, rangeText, colToLetters } = require('../addr');

const isInput = (c) => c.g < 0 && !c.ghost && (c.k === 'n' || c.k === 'b');
const isFormula = (c) => c.g >= 0 && !c.ghost;
const holds = (c) => isInput(c) || isFormula(c);

function hiddenThings(model) {
  const wb = model.wb, out = [];
  for (const sh of wb.sheets) {
    const items = [...sh.cells.values()].filter(holds);
    if (!items.length) continue;
    const nF = items.filter(isFormula).length, nI = items.length - nF;
    const parts = [nF && `${nF} formula${nF > 1 ? 's' : ''}`, nI && `${nI} typed number${nI > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
    if (sh.state !== 'visible') {
      const very = sh.state === 'veryHidden';
      out.push(makeRisk(model, {
        check: very ? 'very-hidden-sheet' : 'hidden-sheet', severity: 'low', sheet: sh.index,
        r1: sh.minR, c1: sh.minC, r2: sh.maxR, c2: sh.maxC, count: items.length,
        title: very ? `Very hidden sheet "${sh.name}" holds ${parts}` : `Hidden sheet "${sh.name}" holds ${parts}`,
        what: `The sheet "${sh.name}" is ${very ? 'very hidden (Excel\'s normal Unhide menu cannot even show it)' : 'hidden'}, and it contains ${parts}.`,
        why: 'Numbers other sheets depend on are living where nobody will look. Anyone editing the visible sheets can change results without knowing why.',
      }));
      continue;
    }
    // hidden rows
    const rowsWith = new Map();
    for (const c of items) if (sh.hiddenRows.has(c.r)) { (rowsWith.get(c.r) || rowsWith.set(c.r, []).get(c.r)).push(c); }
    for (const [r, cells] of [...rowsWith].sort((a, b) => a[0] - b[0]).slice(0, 25)) {
      const f = cells.find(isFormula) || cells[0];
      out.push(makeRisk(model, {
        check: 'hidden-row', severity: 'low', sheet: sh.index, r1: r, c1: Math.min(...cells.map((c) => c.c)), r2: r, c2: Math.max(...cells.map((c) => c.c)), count: cells.length,
        title: `Hidden row ${r} contains ${isFormula(f) ? 'a formula' : 'inputs'}`,
        what: `Row ${r} is hidden but holds ${cells.length} ${cells.length > 1 ? 'cells' : 'cell'}${isFormula(f) ? `, for example ${addr(f.r, f.c)} ${formulaText(model, f)}` : ''}.`,
        why: 'Hidden rows are easy to forget and can feed totals people think they fully understand.',
      }));
    }
    // hidden columns
    const colsWith = new Map();
    for (const c of items) if (sh.isColHidden(c.c)) { (colsWith.get(c.c) || colsWith.set(c.c, []).get(c.c)).push(c); }
    for (const [c, cells] of [...colsWith].sort((a, b) => a[0] - b[0]).slice(0, 25)) {
      const f = cells.find(isFormula) || cells[0];
      out.push(makeRisk(model, {
        check: 'hidden-column', severity: 'low', sheet: sh.index, r1: Math.min(...cells.map((x) => x.r)), c1: c, r2: Math.max(...cells.map((x) => x.r)), c2: c, count: cells.length,
        title: `Hidden column ${colToLetters(c)} contains ${isFormula(f) ? 'formulas' : 'inputs'}`,
        what: `Column ${colToLetters(c)} is hidden but holds ${cells.length} ${cells.length > 1 ? 'cells' : 'cell'}${isFormula(f) ? `, for example ${addr(f.r, f.c)} ${formulaText(model, f)}` : ''}.`,
        why: 'Hidden columns are easy to forget and can feed totals people think they fully understand.',
      }));
    }
  }
  return out;
}

function volatileFunctions(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const info = wb.groups[b.g].info;
    if (!info || !info.volatile.length) continue;
    const names = [...new Set(info.volatile)];
    const cell = wb.sheets[b.sheet].get(b.r1, b.c1);
    out.push(makeRisk(model, {
      check: 'volatile-function', severity: 'low', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count, key: names.join('+'),
      title: `Volatile function ${names.join(', ')}`,
      what: `${formulaText(model, cell)} uses ${names.join(' and ')}, which recalculates every time anything changes${names.includes('INDIRECT') || names.includes('OFFSET') ? ' and hides which cells it really reads' : ''}.`,
      why: 'Volatile functions slow big workbooks down, and INDIRECT/OFFSET make the dependency chain invisible to Excel\'s own tracing tools.',
    }));
  }
  return out;
}

function complexFormulas(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.g < 0) continue;
    const g = wb.groups[b.g];
    if (!g.info) continue;
    const cell = wb.sheets[b.sheet].get(b.r1, b.c1);
    const text = formulaText(model, cell);
    if (g.info.depth >= 8 || text.length >= 400 || g.info.nodes >= 90) {
      out.push(makeRisk(model, {
        check: 'complex-formula', severity: 'low', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count,
        title: 'Very long or deeply nested formula',
        what: `${addr(b.r1, b.c1)} holds a formula ${text.length} characters long, nested ${g.info.depth} levels deep.`,
        why: 'Formulas this complex are hard to check by eye and easy to break when edited. Splitting them into steps makes mistakes visible.',
      }));
    }
  }
  return out;
}

// numeric inputs nobody reads: only small, labelled settings ("Shipping cost per unit"), never data tables
function unusedInputs(model, labeler) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.kind !== 'const' || b.role !== 'unused' || b.count > 3) continue;
    const sh = wb.sheets[b.sheet];
    if (sh.state !== 'visible') continue;
    const cell = sh.get(b.r1, b.c1);
    if (wb.styles[cell.s] === 'date') continue;
    if (!labeler.rowLabel(b.sheet, b.r1, b.c1)) continue;
    const label = labeler.cell(b.sheet, b.r1, b.c1);
    out.push(makeRisk(model, {
      check: 'unused-input', severity: 'low', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count, key: label,
      title: `Input "${label}" is never used`,
      what: `${addr(b.r1, b.c1)} ("${label}") holds a number that no formula reads.`,
      why: 'Either the input is leftover, or a formula that should use it has the value typed in instead. Changing it changes nothing.',
    }));
  }
  return out;
}

function unreadableFormulas(model) {
  const wb = model.wb, out = [];
  for (const b of model.blocks) {
    if (b.g < 0 || !wb.groups[b.g].bad) continue;
    out.push(makeRisk(model, {
      check: 'unreadable-formula', severity: 'low', sheet: b.sheet, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count,
      title: 'Formula sheetxray could not read',
      what: `The formula in ${addr(b.r1, b.c1)} (${wb.groups[b.g].key.replace(/^BAD:/, '=')}) uses syntax sheetxray does not understand yet, so it is not part of the map.`,
      why: 'Arrows from and to this cell may be missing. Please report it so the parser can learn it.',
    }));
  }
  return out;
}

module.exports = { hiddenThings, volatileFunctions, complexFormulas, unusedInputs, unreadableFormulas, rangeText };
