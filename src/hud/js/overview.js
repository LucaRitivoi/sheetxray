// The first screen: the health score, the headline numbers, one row per sheet, and the worst risks.
import { h, chip, ring, plural, md, clear } from './dom.js';
import { EMPTY } from './copy.js';

function riskChips(c) {
  const out = [];
  if (c.high) out.push(chip(`${c.high} high`, 'high'));
  if (c.medium) out.push(chip(`${c.medium} medium`, 'medium'));
  if (c.low) out.push(chip(`${c.low} low`, 'low'));
  return out.length ? out : [h('span', { class: 'good-note' }, 'no problems')];
}

export function renderOverview(stage, ov, A) {
  clear(stage);
  const total = ov.risks.high + ov.risks.medium + ov.risks.low;
  const verdict = total === 0 ? EMPTY.noRisks
    : `${plural(total, 'thing')} worth checking: ${ov.risks.high} high, ${ov.risks.medium} medium, ${ov.risks.low} low.`;
  const cards = [
    [ov.formulaCount.toLocaleString(), 'formulas', 'Cells that calculate something'], [ov.blockCount.toLocaleString(), 'formula groups', 'Neighbouring cells that all calculate the same way count as one group'],
    [ov.inputBlockCount.toLocaleString(), 'typed-in inputs', 'Groups of numbers a person typed in that formulas use'], [String(ov.sheets.length), ov.sheets.length === 1 ? 'sheet' : 'sheets', 'Tabs along the bottom of Excel'],
    ov.names ? [String(ov.names), 'named ranges', 'Cells or ranges that were given a name in Excel'] : null, ov.tables ? [String(ov.tables), 'tables', 'Excel tables'] : null,
  ].filter(Boolean).map(([v, k, tip]) => h('div', { class: 'card', title: tip }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, k)));

  const notes = [];
  if (ov.readFromCopy) notes.push(chip('Excel has this file open: showing a copy, your file is untouched', 'medium'));
  if (ov.externalLinks) notes.push(chip(`${plural(ov.externalLinks, 'link')} to other workbooks`, 'medium'));
  if (ov.hasMacros) notes.push(chip('contains macros (never run by sheetxray)'));
  if (ov.hasCharts) notes.push(chip('has charts'));
  if (ov.hasPivots) notes.push(chip('has pivot tables'));
  if (ov.parseErrors) notes.push(chip(`${plural(ov.parseErrors, 'formula')} could not be read`, 'low'));
  if (ov.dismissedCount) notes.push(chip(`${ov.dismissedCount} dismissed`));

  const rows = ov.sheets.map((sh) => h('tr', { class: 'row', tabindex: '0', onclick: () => A.openSheet(sh.index), onkeydown: (e) => { if (e.key === 'Enter') A.openSheet(sh.index); } },
    h('td', null, h('span', { class: 'lab' }, sh.name), sh.state !== 'visible' ? h('span', { class: 'faint' }, ` (${sh.state})`) : null),
    h('td', { class: 'num' }, sh.formulas.toLocaleString()), h('td', { class: 'num' }, sh.blocks.toLocaleString()),
    h('td', null, ...riskChips(sh.risks))));

  const top = ov.topRisks.length ? ov.topRisks.map((r) => h('div', { class: 'riskrow', tabindex: '0', onclick: () => A.showRisk(r), onkeydown: (e) => { if (e.key === 'Enter') A.showRisk(r); } },
    chip(r.severity, r.severity), h('span', null, r.title), h('span', { class: 'loc' }, `${r.sheet}!${r.range}`)))
    : [h('div', { class: 'empty good-note' }, EMPTY.noRisks)];

  stage.appendChild(h('div', { class: 'scroll' },
    h('div', { class: 'hero' },
      h('div', null, h('h1', null, ov.file), h('div', { class: 'sub' }, verdict),
        h('div', { class: 'sub faint' }, `Read in ${ov.totalMs} ms. Read-only: your file is never changed and nothing leaves this computer.`)),
      ring(ov.health, true)),
    h('div', { class: 'cards' }, cards),
    notes.length ? h('div', { class: 'notes' }, notes) : null,
    h('h2', { class: 'sec' }, 'Sheets'), h('div', { class: 'sec-sub' }, 'Click a sheet to see how its calculations connect.'),
    h('table', { class: 'sheets' }, h('thead', null, h('tr', null, h('th', null, 'Sheet'), h('th', { class: 'num' }, 'Formulas'), h('th', { class: 'num', title: 'Neighbouring cells that calculate the same way count as one group' }, 'Formula groups'), h('th', null, 'Risks'))), h('tbody', null, rows)),
    h('h2', { class: 'sec' }, total ? 'Problems found' : 'Risks'), total ? h('div', { class: 'sec-sub' }, 'Worst first. Click one to jump to the cell and see why it matters.') : null,
    h('div', null, top),
    total > ov.topRisks.length ? h('div', { class: 'p-sub', style: '' }, md(`Showing the worst ${ov.topRisks.length}. Open the **Risks** tab on the right for all ${total}.`)) : null));
}
