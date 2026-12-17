// The small key in the corner of the Sheet map and the Grid: what each colour and outline means, in one line each.
import { h } from './dom.js';
import { LEGEND } from './copy.js';
import { load, save } from './store.js';

const LEGEND_KEY = 'sheetxray.legend.v1'; // '0' = the person folded the key away; it stays folded next time

export function legendBox() {
  // The key starts open the first time (newcomers need it), folds away on small windows, and remembers if the person closed it.
  const open = window.innerWidth >= 960 && load(LEGEND_KEY) !== '0';
  const list = h('div', { class: 'legend-list', style: open ? '' : 'display:none' }, LEGEND.map(([kind, text]) => h('div', { class: 'legend-row' }, h('span', { class: 'sw ' + (kind === 'risk' ? 'riskflag' : kind), 'aria-hidden': 'true' }), h('span', null, text))));
  const btn = h('button', { class: 'legend-toggle', 'aria-expanded': String(open), onclick: () => { const on = list.style.display === 'none'; list.style.display = on ? '' : 'none'; btn.setAttribute('aria-expanded', String(on)); btn.textContent = on ? 'Key ▾' : 'Key ▸ what the colours mean'; save(LEGEND_KEY, on ? '1' : '0'); } }, open ? 'Key ▾' : 'Key ▸ what the colours mean');
  return h('div', { class: 'legend-box', role: 'group', 'aria-label': 'Key to the colours and shapes' }, btn, list);
}
