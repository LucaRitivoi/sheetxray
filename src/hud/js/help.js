// The welcome card (first visit), the Help popup (the "?" button), and the health-score explanation.
// "Skip", closing it, or starting the tour all count as "seen", and that is remembered in this browser only.
import { h } from './dom.js';
import { openDialog, closeDialog } from './dialog.js';
import { startTour } from './tour.js';
import { load, save, forget, KEYS } from './store.js';
import { WELCOME, SHORTCUTS, FAQ, HEALTH, VIEW_NOTES, healthBreakdown } from './copy.js';

const intro = () => [
  h('p', { class: 'lead' }, WELCOME.lead),
  h('div', { class: 'p-sec' }, 'Here you can', h('span', { class: 'grow' })),
  h('ol', { class: 'things' }, WELCOME.things.map(([t, d]) => h('li', null, h('b', null, t), h('div', { class: 'dim' }, d)))),
];

export const welcomeSeen = () => load(KEYS.welcome) === '1';

/** The card shown the first time. Whatever way it is closed, it is not shown again in this browser. */
export function openWelcome(A) {
  let tour = false;
  openDialog({ label: WELCOME.title, onClose: () => { save(KEYS.welcome, '1'); if (tour) startTour(A); } }, (dialog, api) => {
    dialog.append(h('h2', null, WELCOME.title), ...intro(),
      h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: api.close }, 'Skip'),
        h('button', { class: 'btn primary', onclick: () => { tour = true; api.close(); } }, 'Show me around')));
  });
}

/** The "?" button: the welcome text again, the tour, keyboard shortcuts and a short FAQ. */
export function openHelp(A) {
  let tour = false;
  openDialog({ label: 'Help', wide: true, onClose: () => { if (tour) startTour(A); } }, (dialog, api) => {
    dialog.append(h('h2', null, 'About sheetxray'), ...intro(),
      h('div', { class: 'acts left' }, h('button', { class: 'btn primary', onclick: () => { tour = true; api.close(); } }, 'Show me around'),
        h('button', { class: 'btn', title: 'Bring back the tip line under the tabs on every screen', onclick: (e) => { for (const v of Object.keys(VIEW_NOTES)) forget(KEYS.tip(v)); A.refreshNote(); e.target.textContent = 'Tips are back'; e.target.disabled = true; } }, 'Show all tips again')),
      h('div', { class: 'p-sec' }, 'Keyboard shortcuts', h('span', { class: 'grow' })),
      h('table', { class: 'keys' }, h('tbody', null, SHORTCUTS.map(([k, d]) => h('tr', null, h('td', null, h('span', { class: 'kbd' }, k)), h('td', null, d))))),
      h('div', { class: 'p-sec' }, 'Questions', h('span', { class: 'grow' })),
      ...FAQ.map(([q, a]) => h('details', { class: 'faq' }, h('summary', null, q), h('p', null, a))),
      h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: api.close }, 'Close')));
  });
}

// ---- health score explanation, as a popover under the score in the header ---------------------------------------------------
let pop = null;
export function closeHealth() { if (pop) { pop.remove(); pop = null; } }

export function toggleHealth(anchor, ov) {
  if (pop) { closeHealth(); anchor.setAttribute('aria-expanded', 'false'); return; }
  const b = healthBreakdown(ov.risks);
  const lines = [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']].filter(([k]) => ov.risks[k]).map(([k, n]) => h('li', null, `${ov.risks[k]} ${n}: takes off ${b.lost[k]}`));
  pop = h('div', { class: 'pop', role: 'dialog', 'aria-label': HEALTH.title },
    h('h3', null, `${HEALTH.title}: ${ov.health} out of 100`), h('p', null, HEALTH.line),
    lines.length ? h('ul', null, lines) : h('p', { class: 'good-note' }, 'Nothing is taking points off right now.'),
    h('div', { class: 'p-sec' }, 'What the levels mean', h('span', { class: 'grow' })),
    HEALTH.levels.map(([k, t]) => h('div', { class: 'lvl' }, h('span', { class: 'chip ' + k }, k), ' ', t)));
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = r.bottom + 8 + 'px'; pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  anchor.setAttribute('aria-expanded', 'true');
  const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop || (!pop.contains(e.target) && !anchor.contains(e.target))) { closeHealth(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', off); document.removeEventListener('keydown', off); } };
  document.addEventListener('mousedown', off); document.addEventListener('keydown', off);
}
export { closeDialog };
