// The small key in the corner of the Sheet map and the Grid: what each colour and outline means, in one line each.
import { h } from './dom.js';
import { LEGEND } from './copy.js';

export function legendBox() {
  const narrow = window.innerWidth < 960; // small windows start with the key folded away so it does not cover the picture
  const list = h('div', { class: 'legend-list', style: narrow ? 'display:none' : '' }, LEGEND.map(([kind, text]) => h('div', { class: 'legend-row' }, h('span', { class: 'sw ' + (kind === 'risk' ? 'riskflag' : kind), 'aria-hidden': 'true' }), h('span', null, text))));
  const btn = h('button', { class: 'legend-toggle', 'aria-expanded': String(!narrow), onclick: () => { const on = list.style.display === 'none'; list.style.display = on ? '' : 'none'; btn.setAttribute('aria-expanded', String(on)); btn.textContent = on ? 'Key ▾' : 'Key ▸'; } }, narrow ? 'Key ▸' : 'Key ▾');
  return h('div', { class: 'legend-box', role: 'group', 'aria-label': 'Key to the colours and shapes' }, btn, list);
}
