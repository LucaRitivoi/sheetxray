// The guided tour: a dimmed screen with a hole around a real part of the page, and a small card that says what it is.
// Next / Back / Skip buttons, and the keyboard: Right and Left arrows move, Escape ends it.
import { h } from './dom.js';
import { TOUR } from './copy.js';

let active = null;

export function endTour() { if (active) active.end(); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function find(selector) {
  for (let i = 0; i < 25; i++) { const el = document.querySelector(selector); if (el && el.getBoundingClientRect().width > 0) return el; await wait(80); }
  return null;
}

export function startTour(A, { onEnd = null } = {}) {
  endTour();
  const startView = A.S.view;
  const hole = h('div', { class: 'tour-hole', 'aria-hidden': 'true' });
  const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-label': 'Guided tour' });
  document.body.append(hole, card);
  let i = 0, token = 0, target = null, ended = false;

  function place() {
    const cw = Math.min(380, window.innerWidth - 24);
    card.style.width = cw + 'px';
    const ch = card.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, pad = 8;
    if (!target) { hole.style.display = 'none'; card.style.left = Math.max(12, (vw - cw) / 2) + 'px'; card.style.top = Math.max(12, (vh - ch) / 2) + 'px'; return; }
    const r = target.getBoundingClientRect();
    hole.style.display = '';
    hole.style.left = r.left - pad + 'px'; hole.style.top = r.top - pad + 'px'; hole.style.width = r.width + pad * 2 + 'px'; hole.style.height = r.height + pad * 2 + 'px';
    const big = r.width * r.height > vw * vh * 0.3;
    const spots = {
      below: [r.left, r.bottom + 14], above: [r.left, r.top - ch - 14], left: [r.left - cw - 14, r.top], right: [r.right + 14, r.top],
      inside: [r.left + (r.width - cw) / 2, r.bottom - ch - 24],
    };
    const fits = ([x, y]) => x >= 8 && y >= 8 && x + cw <= vw - 8 && y + ch <= vh - 8;
    const order = big ? ['inside', 'below', 'above'] : ['below', 'left', 'above', 'right', 'inside'];
    const pick = order.find((k) => fits(spots[k])) || 'inside';
    let [x, y] = spots[pick];
    card.style.left = Math.max(8, Math.min(x, vw - cw - 8)) + 'px'; card.style.top = Math.max(8, Math.min(y, vh - ch - 8)) + 'px';
  }

  async function show(n) {
    const my = ++token; i = n;
    const step = TOUR[n];
    card.style.visibility = 'hidden';
    if (step.view && A.S.view !== step.view) await A.setView(step.view);
    if (A.S.sideTab !== step.sideTab) A.setSideTab(step.sideTab);
    target = await find(step.target);
    if (my !== token || ended) return;
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const last = n === TOUR.length - 1;
    card.replaceChildren(
      h('div', { class: 'tour-step' }, `Step ${n + 1} of ${TOUR.length}`),
      h('h2', null, step.title), h('p', null, step.text),
      h('div', { class: 'acts' },
        h('button', { class: 'btn small', onclick: end }, 'Skip tour'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', disabled: n === 0, onclick: () => show(n - 1) }, 'Back'),
        h('button', { class: 'btn small primary', onclick: () => (last ? end() : show(n + 1)) }, last ? 'Done' : 'Next')));
    card.style.visibility = '';
    place();
    const next = card.querySelector('.btn.primary'); if (next) next.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight' && i < TOUR.length - 1) { e.preventDefault(); show(i + 1); }
    else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); show(i - 1); }
  }
  async function end() {
    if (ended) return; ended = true; active = null; token++;
    document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', place);
    hole.remove(); card.remove();
    if (A.S.view !== startView) await A.setView(startView);
    A.setSideTab('detail');
    if (onEnd) onEnd();
  }
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  active = { end };
  show(0);
}
