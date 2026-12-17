// The HUD's brain: holds what is selected, switches between the four views (overview, workbook map, sheet map, grid),
// and keeps the header and the side panel in step. Every view asks it to do things through the "A" object below.
import { h, clear, ring, plural } from './dom.js';
import { get, post } from './api.js';
import { renderOverview } from './overview.js';
import { renderWbMap } from './wbmap.js';
import { mountSheetMap } from './sheetmap.js';
import { mountGrid } from './grid.js';
import { renderSide } from './side.js';
import { mountSearch } from './search.js';
import { openHelp, openWelcome, welcomeSeen, toggleHealth, closeHealth } from './help.js';
import { load, save, KEYS } from './store.js';
import { VIEW_NOTES, TAB_TITLES } from './copy.js';

const S = { overview: null, view: 'overview', sheet: 0, sel: null, detail: null, sideTab: 'detail', trace: null, ai: null, risks: [], persist: false, keepScroll: false };
const top = document.getElementById('top'), stageEl = document.getElementById('stage'), side = document.getElementById('side');
// the stage holds a one-line tip for the current view, then the view itself (every view draws into 'stage' below)
const noteEl = h('div', { class: 'viewnote', role: 'note' });
const stage = h('div', { class: 'viewbody' });
stageEl.append(noteEl, stage);
let ctl = null, mountToken = 0, selSeq = 0, toastTimer = 0;

const VIEWS = [['overview', 'Overview'], ['wbmap', 'Workbook map'], ['sheet', 'Sheet map'], ['grid', 'Grid']];

function toast(msg) {
  const old = stage.querySelector('.toast'); if (old) old.remove();
  const t = h('div', { class: 'toast', role: 'status' }, msg); stage.appendChild(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 4500);
}
const fail = (e) => { console.error(e); toast('Something went wrong: ' + (e && e.message ? e.message : e)); };

// ---- header ------------------------------------------------------------------------------------------------------
const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
const pickEl = h('select', { class: 'sheet-pick', 'aria-label': 'Sheet', onchange: (e) => A.openSheet(+e.target.value, S.view === 'grid' ? 'grid' : 'sheet') });
const healthEl = h('button', { class: 'health', 'aria-expanded': 'false', title: 'What does this score mean?', onclick: () => toggleHealth(healthEl, S.overview) });
const helpEl = h('button', { class: 'help-btn', 'aria-label': 'Help', title: 'Help, a quick tour and keyboard shortcuts (press ?)', onclick: () => openHelp(A) }, '?');
const searchEl = h('div', { class: 'search' });
function paintHeader() {
  const ov = S.overview;
  clear(tabsEl).append(...VIEWS.map(([id, text]) => h('button', { class: 'tab', role: 'tab', title: TAB_TITLES[id], 'aria-selected': String(S.view === id), onclick: () => A.setView(id) }, text)));
  clear(pickEl).append(...ov.sheets.map((s) => h('option', { value: String(s.index) }, s.name + (s.state !== 'visible' ? ` (${s.state})` : ''))));
  pickEl.value = String(S.sheet);
  pickEl.style.display = S.view === 'sheet' || S.view === 'grid' ? '' : 'none';
  clear(healthEl).append(ring(ov.health, false), h('span', { class: 'dim' }, ov.health >= 80 ? 'healthy' : ov.health >= 50 ? 'needs a look' : 'risky'), h('span', { class: 'faint', 'aria-hidden': 'true' }, 'ⓘ'));
  paintNote();
}
// the tip under the tabs; closing it is remembered per view in this browser
function paintNote() {
  const text = VIEW_NOTES[S.view];
  clear(noteEl);
  noteEl.style.display = text && load(KEYS.tip(S.view)) !== '1' ? '' : 'none';
  if (noteEl.style.display === 'none') return;
  noteEl.append(h('span', { class: 'note-i', 'aria-hidden': 'true' }, 'i'), h('span', { class: 'note-t' }, text), h('button', { class: 'note-x', 'aria-label': 'Hide this tip', title: 'Hide this tip (Help can bring it back)', onclick: () => { save(KEYS.tip(S.view), '1'); paintNote(); } }, '×'));
}

// ---- views -------------------------------------------------------------------------------------------------------
async function mountView() {
  const my = ++mountToken, stale = () => my !== mountToken; // a newer view replaced this one while it was loading
  if (ctl && ctl.destroy) ctl.destroy();
  ctl = null; paintHeader();
  try {
    let c = null;
    if (S.view === 'overview') renderOverview(stage, S.overview, A);
    else if (S.view === 'wbmap') await renderWbMap(stage, A, stale);
    else if (S.view === 'sheet') c = await mountSheetMap(stage, A, stale);
    else c = await mountGrid(stage, A, stale);
    if (my !== mountToken) { if (c && c.destroy) c.destroy(); return; }
    ctl = c;
    if (!S.detail && S.sideTab === 'detail') paintSide(); // the empty-panel hint depends on the view
  } catch (e) { fail(e); }
}
const paintSide = (keep) => { S.keepScroll = !!keep; renderSide(side, A); };

// fetch details for the newest selection only; returns false if the answer arrived too late to matter
async function loadDetail(fetcher, seq) {
  let d = null;
  try { d = await fetcher(); } catch (e) { if (seq === selSeq) fail(e); }
  if (seq !== selSeq) return false;
  S.detail = d; S.sideTab = 'detail';
  paintSide();
  return true;
}

// ---- the actions every view can call --------------------------------------------------------------------------------
const A = {
  S,
  toast,
  repaintSide() { paintSide(true); },
  refreshNote: paintNote,
  setView(v) { if (S.view === v) return Promise.resolve(); S.view = v; return mountView(); },
  setSideTab(t) { S.sideTab = t; paintSide(); },
  openSheet(i, view = 'sheet') { S.sheet = i; S.sel = null; S.detail = null; S.trace = null; S.ai = null; S.view = view; mountView(); paintSide(); },
  async selectCell(sheet, r, c) {
    const seq = ++selSeq;
    S.sel = { sheet, r, c }; S.trace = null; S.ai = null;
    if (!(await loadDetail(() => get(`/api/cell?sheet=${sheet}&r=${r}&c=${c}`), seq))) return;
    if (S.detail && S.detail.block) S.sel.block = S.detail.block.id;
    if (ctl && ctl.redraw) ctl.redraw();
    if (S.view === 'sheet' && S.sel.block !== undefined && ctl && ctl.focusBlock) ctl.focusBlock(S.sel.block);
  },
  async selectBlock(id) {
    const seq = ++selSeq;
    S.trace = null; S.ai = null;
    if (!(await loadDetail(() => get(`/api/block?id=${id}`), seq)) || !S.detail) return;
    S.sel = { sheet: S.detail.sheet, r: S.detail.r, c: S.detail.c, block: id };
    if (ctl && ctl.redraw) ctl.redraw();
  },
  // jump to a cell: in the sheet map or grid if one is open, otherwise the grid
  async reveal(sheet, r, c) {
    S.sideTab = 'detail';
    const wanted = S.view === 'sheet' || S.view === 'grid' ? S.view : 'grid';
    if (wanted !== S.view || sheet !== S.sheet) { S.sheet = sheet; S.view = wanted; await mountView(); }
    await A.selectCell(sheet, r, c);
    if (S.view === 'grid' && ctl && ctl.focusCell) ctl.focusCell(r, c, true);
  },
  async openBlockOnSheet(block, sheet) {
    if (S.view !== 'sheet' || sheet !== S.sheet) { S.sheet = sheet; S.view = 'sheet'; await mountView(); }
    await A.selectBlock(block);
    if (ctl && ctl.focusBlock) ctl.focusBlock(block);
  },
  showRisk(r) { A.reveal(r.sheetIndex, r.r, r.c); },
  deselect() { selSeq++; S.sel = null; S.detail = null; S.trace = null; S.ai = null; if (ctl && ctl.redraw) ctl.redraw(); paintSide(); },
  async trace(dir) {
    if (!S.sel) return;
    const q = S.sel.block !== undefined ? `block=${S.sel.block}` : `sheet=${S.sel.sheet}&r=${S.sel.r}&c=${S.sel.c}`;
    try {
      const t = await get(`/api/trace?${q}&dir=${dir}`);
      const sheets = Object.keys(t.sheets);
      const where = sheets.length > 1 ? ` across ${sheets.length} sheets (${sheets.join(', ')})` : sheets.length ? ` on ${sheets[0]}` : '';
      const own = t.ids.length ? t.cells : 0;
      S.trace = { dir, set: new Set(t.ids), text: !t.ids.length ? 'Nothing to highlight.' : dir === 'back' ? `Everything highlighted feeds into this number: ${plural(own, 'cell')} in ${plural(t.ids.length, 'group')}${where}.` : `Everything highlighted changes if this changes: ${plural(own, 'cell')} in ${plural(t.ids.length, 'group')}${where}.` };
      if (S.view !== 'sheet') { S.view = 'sheet'; await mountView(); }
      else if (ctl && ctl.redraw) ctl.redraw();
      paintSide(true);
    } catch (e) { fail(e); }
  },
  clearTrace() { S.trace = null; if (ctl && ctl.redraw) ctl.redraw(); paintSide(true); },
  async dismiss(id, on) {
    try {
      const res = await post('/api/dismiss', { id, dismissed: on });
      S.overview = { ...S.overview, ...res.overview };
      S.risks = (await get('/api/risks')).risks;
      paintHeader();
      if (S.view === 'overview') renderOverview(stage, S.overview, A); else if (ctl) { if (ctl.reload) ctl.reload(); if (ctl.refresh) ctl.refresh(); else if (ctl.redraw) ctl.redraw(); }
      if (S.sel && S.detail) { const keep = S.sel; S.detail = await get(S.sel.block !== undefined ? `/api/block?id=${S.sel.block}` : `/api/cell?sheet=${keep.sheet}&r=${keep.r}&c=${keep.c}`); }
      paintSide(true);
      toast(on ? 'Dismissed. It no longer counts toward the score.' : 'Brought back.');
    } catch (e) { fail(e); }
  },
  async setPersist(on) {
    try { const r = await post('/api/persist', { persist: on }); S.persist = r.persist; toast(r.persist ? 'Dismissals will be saved next to the file.' : 'Removed the saved dismissals file.'); } catch (e) { S.persist = !on; fail(e); }
    paintSide(true);
  },
};

// ---- start ---------------------------------------------------------------------------------------------------------------------
async function start() {
  top.append(h('div', { class: 'brand' }, h('b', null, 'sheet'), 'xray'), h('div', { class: 'file-chip', id: 'filechip' }), tabsEl, pickEl, h('div', { class: 'spacer' }), searchEl, healthEl, helpEl);
  clear(stage).appendChild(h('div', { class: 'loading' }, 'Reading…'));
  try {
    const [ov, rk] = await Promise.all([get('/api/overview'), get('/api/risks')]);
    S.overview = ov; S.risks = rk.risks; S.persist = !!rk.persist;
    document.title = `${ov.file} · sheetxray`;
    document.getElementById('filechip').textContent = ov.file; document.getElementById('filechip').title = ov.file;
    S.view = 'overview';
    mountSearch(searchEl, A);
    await mountView(); paintSide();
    if (!welcomeSeen()) openWelcome(A); // first time in this browser
  } catch (e) { clear(stage).appendChild(h('div', { class: 'empty' }, 'Could not load the workbook: ' + e.message)); }
}
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('.modal-back, .tour-card, .pop') && !typing() && S.sel) A.deselect();
  else if (e.key === '?' && !typing() && !document.querySelector('.modal-back, .tour-card')) { e.preventDefault(); closeHealth(); openHelp(A); }
});
start();
