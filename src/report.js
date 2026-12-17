'use strict';
// "sheetxray report": one self-contained HTML file (no scripts, no network, styles inline) that you can email.
// It holds the health score, every risk with its explanation, and a plain-English walk through each sheet.
// Every piece of text that came from the spreadsheet is HTML-escaped, and the page carries a Content-Security-Policy
// that forbids scripts entirely, so even a hostile workbook cannot make the report run anything.

const { rangeText } = require('./addr');
const { formatValue } = require('./format');
const { formulaText } = require('./risks/util');
const { SEVERITY, HEALTH_LINE } = require('./risks/advice');

const MARKER = '<!-- sheetxray-report -->';
const MAX_BLOCKS_PER_SHEET = 400;
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
// "**bold**" and "`code`" in our own explanation text, after escaping
const md = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : (many || one + 's')}`;
const clip = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const CSS = `
:root{--bg:#070d14;--panel:#0d1823;--line:#1e3a4d;--text:#d3e9f5;--dim:#86a2b4;--cyan:#3fe0ff;--high:#ff5b72;--med:#ffb347;--low:#7fa8ff;--ok:#38f0c3}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 "Segoe UI",system-ui,-apple-system,Arial,sans-serif}
main{max-width:980px;margin:0 auto;padding:32px 24px 60px}
h1{font-size:28px;margin:0 0 4px;overflow-wrap:anywhere}h2{font-size:13px;text-transform:uppercase;letter-spacing:.12em;color:var(--dim);margin:36px 0 12px;border-bottom:1px solid var(--line);padding-bottom:6px}
.brand{color:var(--dim);font-size:13px;margin-bottom:18px}.brand b{color:var(--cyan)}
.hero{display:flex;gap:24px;align-items:center;justify-content:space-between}.sub{color:var(--dim)}
.score{flex:none;text-align:center;border:3px solid var(--ok);border-radius:50%;width:110px;height:110px;display:flex;flex-direction:column;align-items:center;justify-content:center}
.score.fair{border-color:var(--med)}.score.poor{border-color:var(--high)}.score b{font-size:32px;line-height:1}.score span{font-size:10px;letter-spacing:.12em;color:var(--dim)}
.cards{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0}.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:8px 14px;min-width:120px}.card b{display:block;font-size:22px;color:#b4f1ff}.card span{font-size:12px;color:var(--dim);text-transform:uppercase;letter-spacing:.04em}
.note{display:inline-block;margin:2px 6px 2px 0;padding:2px 10px;border:1px solid var(--line);border-radius:99px;font-size:12px;color:var(--dim)}
.risk{background:var(--panel);border:1px solid var(--line);border-left:5px solid var(--low);border-radius:10px;padding:12px 16px;margin:12px 0;break-inside:avoid}
.risk.high{border-left-color:var(--high)}.risk.medium{border-left-color:var(--med)}
.tag{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:1px 8px;border-radius:99px;border:1px solid currentColor;margin-right:8px;color:var(--low)}
.high .tag{color:var(--high)}.medium .tag{color:var(--med)}
.risk h3{font-size:16px;margin:0 0 4px}.guide{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 18px;margin:18px 0}.guide h2{margin:0 0 6px;border:0;padding:0}.guide p,.guide li{color:var(--dim);font-size:14px;margin:4px 0}.guide ul{padding-left:20px;margin:4px 0}.guide b{color:var(--text)}.todo{border-left:2px solid var(--ok);padding-left:10px;margin:8px 0 0;font-size:14px}.todo b{color:var(--ok)}.where{font-family:Consolas,monospace;color:var(--cyan);font-size:13px}.why{color:var(--dim);border-left:2px solid var(--line);padding-left:10px;margin:8px 0 0;font-size:14px}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:var(--dim);font-weight:500;font-size:12px;padding:4px 8px}td{padding:7px 8px;border-top:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
td.r{font-family:Consolas,monospace;font-size:12.5px;color:var(--cyan);white-space:nowrap}.f{font-family:Consolas,monospace;font-size:12.5px;color:var(--dim)}
.role{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--dim);white-space:nowrap}.role.input{color:#bfeeff}.role.calc{color:var(--cyan)}.role.output{color:var(--ok)}
code{font-family:Consolas,monospace;font-size:.92em;color:#b4f1ff}.foot{margin-top:40px;color:var(--dim);font-size:12.5px;border-top:1px solid var(--line);padding-top:12px}
@media print{body{background:#fff;color:#111}.card,.risk{background:#fff}.brand,.sub,.why,.f,th,.foot,.role,.card span{color:#444}.where,td.r,code,.card b{color:#064}h2{color:#333}}
`;

function riskHtml(r) {
  return `<div class="risk ${esc(r.severity)}"><h3><span class="tag">${esc(r.severity)}</span>${esc(r.title)}</h3>` +
    `<div class="where">${esc(r.sheet)}!${esc(r.range)}${r.count > 1 ? ` · ${plural(r.count, 'cell')}` : ''}</div>` +
    `<p>${md(r.what)}</p><p class="why"><b>Why it matters:</b> ${md(r.why)}</p>${r.todo ? `<p class="todo"><b>What to check:</b> ${md(r.todo)}</p>` : ''}</div>`;
}

function sheetHtml(result, si) {
  const { wb, model, labeler, explainer } = result;
  const sheet = wb.sheets[si], sum = result.summary.sheets[si];
  const all = model.sheetBlocks[si].slice().sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
  const shown = all.slice(0, MAX_BLOCKS_PER_SHEET);
  const tag = sheet.state === 'visible' ? '' : ` <span class="note">${sheet.state === 'veryHidden' ? 'very hidden' : 'hidden'} sheet</span>`;
  let h = `<h3 style="margin:26px 0 4px">${esc(sheet.name)}${tag}</h3><div class="sub">${plural(sum.formulas, 'formula')} in ${plural(sum.blocks, 'block')}, ${plural(sum.inputs, 'input block')}</div>`;
  if (!shown.length) return h + '<p class="sub">Nothing here that formulas read or that is a formula.</p>';
  h += '<table><thead><tr><th>Part</th><th>Range</th><th>What it is</th></tr></thead><tbody>';
  for (const b of shown) {
    const first = sheet.get(b.r1, b.c1), label = labeler.block(b);
    let what;
    if (b.g >= 0 && first) {
      const d = explainer.describe(si, b.r1, b.c1);
      what = `${md(d ? d.english : '')}<div class="f">${esc(clip(formulaText(model, first), 200))}</div>`;
    } else what = `Typed value${b.count > 1 ? 's' : ''}${first ? `, for example <code>${esc(clip(formatValue(first, wb), 40))}</code>` : ''}`;
    h += `<tr><td>${label ? esc(label) : '<span class="sub">(no label)</span>'}<div class="role ${esc(b.role)}">${esc(b.role === 'calc' ? 'calculation' : b.role === 'output' ? 'result' : b.role)}</div></td>` +
      `<td class="r">${esc(rangeText(b.r1, b.c1, b.r2, b.c2))}${b.count > 1 ? `<div class="sub">${plural(b.count, 'cell')}</div>` : ''}</td><td>${what}</td></tr>`;
  }
  h += '</tbody></table>';
  if (all.length > shown.length) h += `<p class="sub">…and ${(all.length - shown.length).toLocaleString('en-US')} more blocks not listed here.</p>`;
  return h;
}

/** The whole report as one HTML string. */
function buildReport(result, { generatedAt = new Date() } = {}) {
  const s = result.summary, total = s.risks.high + s.risks.medium + s.risks.low;
  const cls = s.health >= 80 ? '' : s.health >= 50 ? ' fair' : ' poor';
  const verdict = total === 0 ? 'No risky mistakes found. This workbook looks sound.' : `${plural(total, 'thing')} worth checking: ${s.risks.high} high, ${s.risks.medium} medium, ${s.risks.low} low.`;
  const notes = [];
  if (s.externalLinks) notes.push(`${plural(s.externalLinks, 'link')} to other workbooks`);
  if (s.hasMacros) notes.push('contains macros (never run by sheetxray)');
  if (s.hasCharts) notes.push('has charts'); if (s.hasPivots) notes.push('has pivot tables');
  if (s.parseErrors) notes.push(`${plural(s.parseErrors, 'formula')} could not be read`);
  const cards = [[s.formulaCount, 'formulas'], [s.blockCount, 'calculation blocks'], [s.inputBlockCount, 'input blocks'], [s.sheets.length, s.sheets.length === 1 ? 'sheet' : 'sheets']]
    .map(([n, k]) => `<div class="card"><b>${n.toLocaleString('en-US')}</b><span>${k}</span></div>`).join('');
  const edges = result.model.sheetEdges().filter((e) => e.from !== e.to);
  const flow = edges.length ? `<h2>How the sheets connect</h2><ul>${edges.map((e) => `<li><b>${esc(result.wb.sheets[e.from].name)}</b> feeds <b>${esc(result.wb.sheets[e.to].name)}</b> (${plural(e.count, 'reference')})</li>`).join('')}</ul>` : '';
  const when = generatedAt.toISOString().slice(0, 10);
  const risks = total ? ['high', 'medium', 'low'].map((sev) => result.risks.filter((r) => r.severity === sev).map(riskHtml).join('')).join('') : '<p>Nothing to flag.</p>';
  return `<!doctype html>\n${MARKER}\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
    `<title>${esc(s.file)}: sheetxray report</title><style>${CSS}</style></head><body><main>` +
    `<div class="brand"><b>sheet</b>xray report · ${when}</div>` +
    `<div class="hero"><div><h1>${esc(s.file)}</h1><div class="sub">${esc(verdict)}</div></div><div class="score${cls}"><b>${s.health}</b><span>HEALTH</span></div></div>` +
    `<div class="guide"><h2>How to read this report</h2><p>sheetxray read the spreadsheet without changing it and checked it for the usual spreadsheet mistakes. Nothing was sent anywhere.</p><ul><li><b>Health score.</b> ${esc(HEALTH_LINE)}</li><li><b>Risks</b> are places where the numbers may be wrong, worst first. Each one says what was found, why it matters and what to check. A risk is a prompt to look, not proof of a mistake.</li><li><b>Levels.</b> ${esc(SEVERITY.high)} ${esc(SEVERITY.medium)} ${esc(SEVERITY.low)}</li><li><b>How each sheet works</b> lists the groups of cells on each sheet in plain English: what is typed in, what is calculated, and what the formulas mean.</li></ul></div><div class="cards">${cards}</div>${notes.map((n) => `<span class="note">${esc(n)}</span>`).join('')}` +
    `<h2>Risks</h2>${risks}${flow}<h2>How each sheet works</h2>${result.wb.sheets.map((_, i) => sheetHtml(result, i)).join('')}` +
    `<div class="foot">Made by sheetxray, read-only: the spreadsheet was not changed and nothing left the computer. Values are the ones Excel last saved. sheetxray never recalculates.</div>` +
    `</main></body></html>\n`;
}

module.exports = { buildReport, MARKER, esc };

// ---- writing the file safely -------------------------------------------------------------------------------------------
const fs = require('node:fs');
const path = require('node:path');

/** Where a report goes by default: the current folder, named after the workbook (never next to or over the workbook). */
function defaultReportName(fileName) {
  return fileName.replace(/\.(xlsx|xlsm)$/i, '').replace(/[^\w.\- ]+/g, '_') + '-sheetxray-report.html';
}

/**
 * Write the report. Refuses to overwrite the spreadsheet itself, anything that is not a .html file, or an existing
 * file that is not an earlier sheetxray report. Returns the absolute path written.
 */
function writeReportFile(html, outPath, { inputPath = null } = {}) {
  const abs = path.resolve(outPath);
  if (!/\.html?$/i.test(abs)) { const e = new Error(`the report must be a .html file (you asked for "${outPath}")`); e.friendly = true; throw e; }
  if (inputPath && path.resolve(inputPath).toLowerCase() === abs.toLowerCase()) { const e = new Error('that would overwrite the spreadsheet itself'); e.friendly = true; throw e; }
  if (fs.existsSync(abs)) {
    let head = '';
    try { const fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(200); fs.readSync(fd, b, 0, 200, 0); fs.closeSync(fd); head = b.toString('utf8'); } catch (err) { /* handled below */ }
    if (!head.includes(MARKER)) { const e = new Error(`"${abs}" already exists and is not a sheetxray report, so I did not overwrite it. Pick another name with -o.`); e.friendly = true; throw e; }
  }
  fs.writeFileSync(abs, html);
  return abs;
}

module.exports.defaultReportName = defaultReportName;
module.exports.writeReportFile = writeReportFile;
