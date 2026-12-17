// The search box in the header: cell addresses ("Budget!B14"), sheet names, named ranges, labels, function names
// (try "VLOOKUP") and any text or number typed into a cell. Press "/" anywhere to jump to it.
import { h, clear } from './dom.js';
import { get, qs } from './api.js';
import { EMPTY } from './copy.js';

const KIND = { address: 'cell', sheet: 'sheet', name: 'name', label: 'label', function: 'formula', value: 'value' };

export function mountSearch(host, A) {
  let items = [], idx = -1, timer = 0, seq = 0;
  const box = h('div', { class: 'results', role: 'listbox', style: 'display:none' });
  const input = h('input', { type: 'search', placeholder: 'Search cells, labels, functions…  ( / )', 'aria-label': 'Search the workbook', autocomplete: 'off', spellcheck: 'false' });
  host.append(input, box);
  const close = () => { box.style.display = 'none'; idx = -1; };
  function paint() {
    clear(box);
    if (!items.length) { box.appendChild(h('div', { class: 'loading' }, input.value.trim() ? EMPTY.noSearch : '')); }
    items.forEach((it, i) => box.appendChild(h('div', { class: 'result' + (i === idx ? ' on' : ''), role: 'option', onmousedown: (e) => { e.preventDefault(); choose(it); } },
      h('span', { class: 'kind' }, KIND[it.type] || it.type), h('span', null, h('div', { class: 't' }, it.title), h('div', { class: 's' }, it.sub)))));
    box.style.display = input.value.trim() ? '' : 'none';
  }
  function choose(it) {
    close(); input.blur();
    if (it.block !== undefined) A.openBlockOnSheet(it.block, it.sheet, it.r, it.c); else A.reveal(it.sheet, it.r, it.c);
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim(); if (!q) { items = []; close(); return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      try { const r = await get('/api/search?' + qs({ q })); if (my === seq) { items = r.results; idx = items.length ? 0 : -1; paint(); } } catch (e) { /* ignore */ }
    }, 160);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); idx = (idx + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); idx = (idx - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && items[idx]) choose(items[idx]);
    else if (e.key === 'Escape') { input.value = ''; items = []; close(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('focus', () => { if (items.length) paint(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); input.select(); }
  });
}
