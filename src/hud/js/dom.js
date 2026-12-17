// Tiny DOM helpers. Everything the HUD shows goes through createElement / createTextNode, never by building HTML strings,
// so text that came out of a spreadsheet (which could contain "<script>") can only ever be shown as plain text.

const SVG_NS = 'http://www.w3.org/2000/svg';

function apply(el, props) {
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'style') el.style.cssText = String(v); // via CSSOM: the page's CSP forbids style attributes
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'value' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}
function addKids(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === undefined || k === null || k === false) continue;
    el.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
  }
  return el;
}

export function h(tag, props, ...kids) { const el = document.createElement(tag); apply(el, props); return addKids(el, kids); }
export function s(tag, props, ...kids) { const el = document.createElementNS(SVG_NS, tag); apply(el, props); return addKids(el, kids); }
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

// "**bold**" and "`code`" in a sentence, safely turned into elements.
export function md(text) {
  const frag = document.createDocumentFragment();
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0, m; text = String(text == null ? '' : text);
  while ((m = re.exec(text))) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    frag.appendChild(m[1] !== undefined ? h('b', { class: 'lab' }, m[1]) : h('code', null, m[2]));
    last = re.lastIndex;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

export const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : (many || one + 's')}`;
export const sevOrder = { high: 0, medium: 1, low: 2 };
export function chip(text, cls) { return h('span', { class: 'chip ' + (cls || '') }, text); }
export function ring(score, big) {
  const cls = score >= 80 ? 'good' : score >= 50 ? 'fair' : 'poor';
  const size = big ? 120 : 34, r = big ? 50 : 14, sw = big ? 9 : 4, c = size / 2, len = 2 * Math.PI * r;
  return s('svg', { class: big ? 'bigring' : 'ring', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': `Health score ${score} out of 100` },
    s('circle', { class: 'bg', cx: c, cy: c, r, fill: 'none', 'stroke-width': sw }),
    s('circle', { class: 'fg ' + cls, cx: c, cy: c, r, fill: 'none', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-dasharray': `${(len * score) / 100} ${len}`, transform: `rotate(-90 ${c} ${c})` }),
    s('text', { class: 'n', x: c, y: big ? c + 8 : c + 4, 'text-anchor': 'middle' }, String(score)),
    big ? s('text', { class: 'l', x: c, y: c + 26, 'text-anchor': 'middle' }, 'HEALTH') : null);
}
