'use strict';
// "sheetxray scan": prints a summary and the risk list in the terminal (or as JSON for scripts and CI).

const { rangeText } = require('./addr');
const { HEALTH_LINE } = require('./risks/advice');

const SEV_LABEL = { high: 'HIGH  ', medium: 'MEDIUM', low: 'LOW   ' };

function color(enabled) {
  const c = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: c('31;1'), yellow: c('33;1'), cyan: c('36'), dim: c('2'), bold: c('1'), green: c('32;1') };
}

function wrap(text, width, indent) {
  const words = String(text).replace(/\*\*|`/g, '').split(/\s+/);
  const lines = []; let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.map((l) => indent + l).join('\n');
}

function formatScan(result, { color: useColor = false, width = 92 } = {}) {
  const k = color(useColor);
  const s = result.summary;
  const out = [];
  out.push(k.bold(`sheetxray scan: ${s.file}`));
  const nSheets = s.sheets.length;
  out.push(`  ${nSheets} sheet${nSheets > 1 ? 's' : ''}, ${s.formulaCount.toLocaleString('en-US')} formulas in ${s.blockCount.toLocaleString('en-US')} block${s.blockCount === 1 ? '' : 's'}, ${s.inputBlockCount} input block${s.inputBlockCount === 1 ? '' : 's'}` +
    `${s.names ? `, ${s.names} defined name${s.names > 1 ? 's' : ''}` : ''}${s.tables ? `, ${s.tables} table${s.tables > 1 ? 's' : ''}` : ''}`);
  for (const sh of s.sheets) {
    const tag = sh.state === 'visible' ? '' : ` [${sh.state === 'veryHidden' ? 'very hidden' : 'hidden'}]`;
    out.push(k.dim(`    ${sh.name}${tag}: ${sh.formulas.toLocaleString('en-US')} formulas, ${sh.blocks} blocks`));
  }
  const notes = [];
  if (s.hasMacros) notes.push('contains macros (never run)');
  if (s.hasCharts) notes.push('has charts');
  if (s.hasPivots) notes.push('has pivot tables');
  if (s.readFromCopy) notes.push('Excel had the file locked, so a temporary copy was read');
  else if (s.openInExcel) notes.push('the file is open in Excel');
  if (s.parseErrors) notes.push(`${s.parseErrors} formula${s.parseErrors > 1 ? 's' : ''} could not be read`);
  if (notes.length) out.push(k.dim('  ' + notes.join(' · ')));
  const hc = s.health >= 85 ? k.green : s.health >= 60 ? k.yellow : k.red;
  out.push('');
  out.push(`  Health ${hc(s.health + '/100')}   ${k.red('High ' + s.risks.high)}  ${k.yellow('Medium ' + s.risks.medium)}  Low ${s.risks.low}`);
  out.push(k.dim(wrap('How to read this: ' + HEALTH_LINE + ' High = the numbers are probably wrong, Medium = worth a look, Low = good to know.', width - 2, '  ')));
  out.push('');
  if (!result.risks.length) out.push(k.green("  No problems found. That does not prove the file is perfect, but the usual mistakes are not here."));
  for (const r of result.risks) {
    const sev = r.severity === 'high' ? k.red(SEV_LABEL.high) : r.severity === 'medium' ? k.yellow(SEV_LABEL.medium) : k.dim(SEV_LABEL.low);
    out.push(`${sev} ${k.cyan(r.sheet + '!' + r.range)}  ${k.bold(r.title)}`);
    out.push(wrap(r.what, width, '        '));
    out.push(k.dim(wrap('Why it matters: ' + r.why, width, '        ')));
    out.push('');
  }
  out.push(k.dim(`  analysed in ${(s.timings.totalMs / 1000).toFixed(2)}s. Nothing left your computer, and your file was not changed.`));
  return out.join('\n');
}

function toJson(result) {
  const s = result.summary;
  return {
    file: s.file,
    summary: {
      sheets: s.sheets, formulas: s.formulaCount, blocks: s.blockCount, inputBlocks: s.inputBlockCount,
      names: s.names, tables: s.tables, externalLinks: s.externalLinks, health: s.health, risks: s.risks,
      hasMacros: s.hasMacros, hasCharts: s.hasCharts, hasPivots: s.hasPivots, parseErrors: s.parseErrors,
    },
    risks: result.risks.map((r) => ({
      id: r.id, check: r.check, severity: r.severity, sheet: r.sheet, range: r.range,
      cell: `${r.sheet}!${rangeText(r.cell.r, r.cell.c, r.cell.r, r.cell.c)}`,
      title: r.title, what: r.what, why: r.why, todo: r.todo, count: r.count,
    })),
  };
}

module.exports = { formatScan, toJson };
