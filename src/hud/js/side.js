// The right-hand panel: "Details" (what the selected cell or block is, its formula in plain English, what it reads
// and what reads it) and "Risks" (every flagged problem, worst first, each dismissable).
import { h, chip, md, clear, plural, sevOrder } from './dom.js';
import { post } from './api.js';
import { aiButton, aiAnswer } from './ai.js';

const ROLE_TEXT = { input: 'Input: typed in by a person', calc: 'Calculation', output: 'Result: nothing else reads it', unused: 'Unused zeros', label: 'Text label', plain: 'Plain value', empty: 'Empty' };
const ROLE_CHIP = { input: 'input', calc: 'calc', output: 'output', unused: 'unused' };

function token(t, A) {
  if (t.k === 'ref' || t.k === 'name') {
    const go = t.to ? () => A.reveal(t.to.sheet, t.to.r1, t.to.c1) : null;
    const showAddr = t.label && t.addr && t.label !== t.addr;
    return h('span', { class: t.k === 'name' ? 'tk-name' : 'tk-ref', title: t.addr ? `Go to ${t.addr}` : '', tabindex: go ? '0' : null, role: go ? 'link' : null, onclick: go, onkeydown: go && ((e) => { if (e.key === 'Enter') go(); }) },
      t.t, showAddr ? h('small', null, t.addr) : null);
  }
  return h('span', { class: 'tk-' + ({ fn: 'fn', op: 'op', num: 'num', str: 'str', err: 'err' }[t.k] || 'p') }, t.t);
}

export function riskCard(r, A) {
  return h('div', { class: `risk ${r.severity}${r.dismissed ? ' dismissed' : ''}` },
    h('div', { class: 'rt' }, chip(r.severity, r.severity), ' ', r.title),
    h('div', null, h('span', { class: 'rl', tabindex: '0', role: 'link', onclick: () => A.reveal(r.sheetIndex, r.r, r.c), onkeydown: (e) => { if (e.key === 'Enter') A.reveal(r.sheetIndex, r.r, r.c); } }, `${r.sheet}!${r.range}`), r.count > 1 ? h('span', { class: 'faint' }, ` · ${plural(r.count, 'cell')}`) : null),
    h('div', { class: 'rw' }, md(r.what)), h('div', { class: 'ry' }, md(r.why)),
    h('div', { class: 'acts' }, h('button', { class: 'btn small', onclick: () => A.reveal(r.sheetIndex, r.r, r.c) }, 'Show me'),
      h('button', { class: 'btn small', onclick: () => A.dismiss(r.id, !r.dismissed) }, r.dismissed ? 'Bring back' : 'Dismiss: I know about this')));
}

function related(list, A, total) {
  if (!list.length) return [h('div', { class: 'dim' }, 'Nothing.')];
  const rows = list.map((x) => {
    const go = x.id !== undefined && x.role !== undefined ? () => A.selectBlock(x.id) : () => A.reveal(x.sheet, x.r1, x.c1);
    const name = x.label || x.blockLabel || x.range;
    return h('div', { class: 'rel' + (x.empty ? ' empty' : ''), tabindex: '0', role: 'link', onclick: go, onkeydown: (e) => { if (e.key === 'Enter') go(); } },
      h('span', { class: 'l' }, name, ' ', h('span', { class: 'a' }, `${x.sheetName}!${x.range}`)),
      h('span', { class: 'v' }, x.empty ? 'empty!' : (x.value !== undefined ? x.value : x.count > 1 ? plural(x.count, 'cell') : '')));
  });
  if (total > list.length) rows.push(h('div', { class: 'dim' }, `…and ${total - list.length} more`));
  return [h('div', { class: 'related' }, rows)];
}

function detailBody(d, A) {
  const kids = [];
  const title = d.blockInfo && d.blockInfo.label ? d.blockInfo.label : (d.label || d.addr);
  kids.push(h('div', { class: 'p-title' }, title));
  kids.push(h('div', { class: 'p-sub' }, d.blockInfo ? `${d.sheetName}!${d.blockInfo.range} · ${plural(d.blockInfo.count, 'cell')}` : `${d.sheetName}!${d.addr}`));
  kids.push(h('div', null, chip(ROLE_TEXT[d.role] || d.role, ROLE_CHIP[d.role] || '')));
  if (d.kind !== 'z') kids.push(h('div', { class: 'p-sec' }, 'Value', h('span', { class: 'grow' })), h('div', { class: 'value' }, d.value === '' ? '(blank)' : d.value));
  if (d.formula) {
    kids.push(h('div', { class: 'p-sec' }, 'In plain English', h('span', { class: 'grow' })), h('div', { class: 'english' }, md(d.formula.english)));
    if (!d.formula.unreadable) kids.push(h('div', { class: 'p-sec' }, 'The formula', h('span', { class: 'grow' })),
      h('div', { class: 'formula' }, d.formula.lines.map((ln) => h('div', { class: `fline i${Math.min(ln.ind, 12)}` }, ln.toks.map((t) => token(t, A))))),
      d.formula.functions.length ? h('div', { class: 'notes' }, d.formula.functions.map((f) => chip(f))) : null);
    else kids.push(h('div', { class: 'formula' }, d.formula.a1));
    for (const x of [aiButton(d, A), aiAnswer(d, A)]) if (x) kids.push(x);
  } else if (d.blockInfo && d.blockInfo.kind === 'const') {
    kids.push(h('div', { class: 'p-sec' }, 'What this is', h('span', { class: 'grow' })), h('div', { class: 'english' }, md(d.blockInfo.count > 1 ? `**${d.blockInfo.count} typed values** that formulas read.` : 'A **typed value** that formulas read.')));
  }
  if (d.risks.length) kids.push(h('div', { class: 'p-sec' }, 'Risks here', h('span', { class: 'grow' })), d.risks.map((r) => riskCard(r, A)));
  if (d.role !== 'empty') {
    kids.push(h('div', { class: 'row-actions' },
      h('button', { class: 'btn small', onclick: () => A.trace('back') }, 'Highlight what this depends on'),
      h('button', { class: 'btn small', onclick: () => A.trace('fwd') }, 'Highlight what depends on this')));
    if (A.S.trace) kids.push(h('div', { class: 'traceinfo' }, A.S.trace.text));
  }
  const rd = d.reads, rb = d.readBy;
  kids.push(h('div', { class: 'p-sec' }, d.blockInfo && rd ? 'This block reads' : 'It reads', h('span', { class: 'grow' })), related(rd || d.precedents, A, rd ? rd.length : d.precedentCount));
  kids.push(h('div', { class: 'p-sec' }, d.blockInfo && rb ? 'This block is read by' : 'It is read by', h('span', { class: 'grow' })), related(rb || d.dependents, A, rb ? rb.length : d.dependentCount));
  return kids;
}

function risksBody(A) {
  const all = A.S.risks, live = all.filter((r) => !r.dismissed), gone = all.filter((r) => r.dismissed);
  const kids = [];
  if (!all.length) kids.push(h('div', { class: 'placeholder' }, h('div', { class: 'big' }, '✓'), 'No risky mistakes found.'));
  for (const sev of ['high', 'medium', 'low']) {
    const list = live.filter((r) => r.severity === sev); if (!list.length) continue;
    kids.push(h('div', { class: 'group-h ' + sev }, `${sev} · ${list.length}`), list.map((r) => riskCard(r, A)));
  }
  if (all.length && !live.length) kids.push(h('div', { class: 'placeholder' }, 'Everything left is dismissed.'));
  if (gone.length) kids.push(h('div', { class: 'group-h' }, `Dismissed · ${gone.length}`), gone.map((r) => riskCard(r, A)));
  if (A.S.overview.hasPath && all.length) {
    kids.push(h('div', { class: 'persist' }, h('label', null,
      h('input', { type: 'checkbox', checked: !!A.S.persist, onchange: (e) => A.setPersist(e.target.checked) }),
      h('span', null, 'Remember dismissed risks next to the spreadsheet. This writes a small ', h('code', null, `${A.S.overview.file}.sheetxray.json`), ' file. Your spreadsheet itself is never touched.'))));
  }
  return kids;
}

export function renderSide(side, A) {
  const nLive = A.S.risks.filter((r) => !r.dismissed).length;
  const tab = (id, text, n) => h('button', { class: 'tab2', role: 'tab', 'aria-selected': String(A.S.sideTab === id), onclick: () => A.setSideTab(id) }, text, n !== undefined ? h('span', { class: 'n' }, chip(String(n), n ? (A.S.risks.some((r) => !r.dismissed && r.severity === 'high') ? 'high' : 'medium') : '')) : null);
  const body = h('div', { class: 'panelbody', role: 'tabpanel' });
  if (A.S.sideTab === 'risks') body.append(...[risksBody(A)].flat(Infinity).filter(Boolean));
  else if (A.S.detail) body.append(...[detailBody(A.S.detail, A)].flat(Infinity).filter(Boolean));
  else body.append(h('div', { class: 'placeholder' }, h('div', { class: 'big' }, '◎'), 'Click a block or cell to see what it is, what it reads, and what reads it.',
    h('div', { class: 'p-sub', style: 'margin-top:14px' }, 'Press ', h('span', { class: 'kbd' }, '/'), ' to search.')));
  const scrollTop = side.querySelector('.panelbody') ? side.querySelector('.panelbody').scrollTop : 0;
  clear(side).append(h('div', { class: 'tabs2', role: 'tablist' }, tab('detail', 'Details'), tab('risks', 'Risks', nLive)), body);
  body.scrollTop = A.S.keepScroll ? scrollTop : 0;
}
