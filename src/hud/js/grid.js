// The grid: a plain spreadsheet-style view of one sheet (values as Excel last saved them), drawn on a canvas that
// only fetches the cells currently on screen, so even a sheet with a million rows scrolls smoothly.
import { h, clear } from './dom.js';
import { get, qs } from './api.js';
import { legendBox } from './legend.js';

const RH = 22, CW = 124, GUT = 52, HEAD = 24, MAX_PX = 12e6;
const ROLE_FILL = { input: 'rgba(207,227,242,.07)', calc: 'rgba(108,192,255,.10)', output: 'rgba(79,209,165,.13)', unused: 'rgba(118,133,143,.05)' };
const SEV = [null, '#93b4ff', '#f2b04a', '#ff7084'];
// numbers are shown to six significant digits (0.342864707 becomes 0.342865); the full value is in the side panel
const shown = (cell) => { if (cell.k !== 'n') return cell.v; const n = Number(cell.v); return Number.isFinite(n) && !Number.isInteger(n) ? String(Number(n.toPrecision(6))) : cell.v; };
const letters = (c) => { let s = ''; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };

export async function mountGrid(stage, A, stale = () => false) {
  clear(stage).appendChild(h('div', { class: 'loading' }, 'Loading the grid…'));
  const info = await get(`/api/sheet/${A.S.sheet}/grid`);
  if (stale()) return null;
  clear(stage);
  const rows = Math.min(info.maxR + 2, Math.floor(MAX_PX / RH)), cols = Math.min(info.maxC + 2, 16384);
  const canvas = h('canvas', { 'aria-label': `Grid of sheet ${info.sheet.name}` });
  const spacer = h('div', { class: 'gridspacer', style: `width:${GUT + cols * CW}px;height:${HEAD + rows * RH}px` });
  const wrap = h('div', { class: 'gridwrap', tabindex: '0', role: 'application', 'aria-label': `Grid of sheet ${info.sheet.name}. Arrow keys move between cells; details appear in the panel on the right.` }, spacer, canvas);
  stage.append(wrap, legendBox());
  if (info.maxR + 2 > rows) stage.appendChild(h('div', { class: 'hint' }, `Showing the first ${(rows - 1).toLocaleString()} of ${info.maxR.toLocaleString()} rows. Use search or the sheet map to find the rest.`));
  const ctx = canvas.getContext('2d');
  let W = 1, Hh = 1, dpr = 1, win = null, gen = 0, raf = 0;
  const lastRow = rows - 1, lastCol = cols - 1; // the cells that can really be reached by scrolling

  function sizeCanvas() {
    dpr = window.devicePixelRatio || 1; W = wrap.clientWidth; Hh = wrap.clientHeight;
    canvas.style.width = W + 'px'; canvas.style.height = Hh + 'px'; canvas.width = Math.round(W * dpr); canvas.height = Math.round(Hh * dpr);
  }
  const view = () => {
    const r1 = Math.max(1, Math.floor(wrap.scrollTop / RH) + 1), c1 = Math.max(1, Math.floor(wrap.scrollLeft / CW) + 1);
    return { r1, c1, r2: Math.min(rows, r1 + Math.ceil((Hh - HEAD) / RH) + 1), c2: Math.min(cols, c1 + Math.ceil((W - GUT) / CW) + 1) };
  };
  // fetch the cells around the visible area. Only the newest request may change the picture (gen), so an answer
  // that was already in flight when the person scrolled, or dismissed a risk, can never overwrite fresher data.
  async function ensure(force) {
    const v = view();
    if (!force && win && v.r1 >= win.r1 && v.r2 <= win.r2 && v.c1 >= win.c1 && v.c2 <= win.c2) return;
    const q = { r1: Math.max(1, v.r1 - 30), c1: Math.max(1, v.c1 - 8), r2: v.r2 + 30, c2: v.c2 + 8 };
    const my = ++gen;
    try {
      const d = await get(`/api/sheet/${A.S.sheet}/cells?${qs(q)}`);
      if (my !== gen) return;
      const m = new Map(); for (const c of d.cells) m.set(c.r * 20000 + c.c, c);
      win = { r1: d.r1, c1: d.c1, r2: d.r2, c2: d.c2, m };
    } catch (e) { return; /* keep the old picture */ }
    draw();
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); ensure(); }); }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, Hh);
    const v = view(), sel = A.S.sel && A.S.sel.sheet === A.S.sheet ? A.S.sel : null;
    ctx.font = '12.5px Consolas, "Cascadia Mono", monospace'; ctx.textBaseline = 'middle';
    for (let r = v.r1; r <= v.r2; r++) {
      const y = HEAD + (r - 1) * RH - wrap.scrollTop;
      for (let c = v.c1; c <= v.c2; c++) {
        const x = GUT + (c - 1) * CW - wrap.scrollLeft;
        ctx.strokeStyle = '#212b35'; ctx.strokeRect(x + .5, y + .5, CW, RH);
        const cell = win && win.m.get(r * 20000 + c);
        if (cell) {
          if (ROLE_FILL[cell.role]) { ctx.fillStyle = ROLE_FILL[cell.role]; ctx.fillRect(x + 1, y + 1, CW - 1, RH - 1); }
          if (cell.risk) { ctx.strokeStyle = SEV[cell.risk]; ctx.lineWidth = 2; ctx.strokeRect(x + 1.5, y + 1.5, CW - 3, RH - 3); ctx.lineWidth = 1; }
          ctx.save(); ctx.beginPath(); ctx.rect(x + 2, y, CW - 4, RH); ctx.clip();
          ctx.fillStyle = cell.k === 'e' ? '#ff7084' : cell.role === 'label' ? '#a4b2bf' : '#e9eff4';
          const right = cell.k === 'n' || cell.k === 'd';
          ctx.textAlign = right ? 'right' : 'left'; ctx.fillText(shown(cell), right ? x + CW - 6 : x + 6, y + RH / 2 + 1); ctx.restore();
        }
        if (sel && sel.r === r && sel.c === c) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, CW - 1, RH - 1); ctx.lineWidth = 1; }
      }
    }
    // headers
    ctx.textAlign = 'center'; ctx.fillStyle = '#141b22'; ctx.fillRect(0, 0, W, HEAD); ctx.fillRect(0, 0, GUT, Hh);
    ctx.fillStyle = '#a4b2bf'; ctx.font = '12px "Segoe UI", sans-serif';
    for (let c = v.c1; c <= v.c2; c++) ctx.fillText(letters(c), GUT + (c - 1) * CW - wrap.scrollLeft + CW / 2, HEAD / 2);
    for (let r = v.r1; r <= v.r2; r++) ctx.fillText(String(r), GUT / 2, HEAD + (r - 1) * RH - wrap.scrollTop + RH / 2);
    ctx.strokeStyle = '#3a4856'; ctx.beginPath(); ctx.moveTo(0, HEAD + .5); ctx.lineTo(W, HEAD + .5); ctx.moveTo(GUT + .5, 0); ctx.lineTo(GUT + .5, Hh); ctx.stroke();
  }
  function cellAt(e) {
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    if (px < GUT || py < HEAD) return null;
    return { r: Math.floor((py - HEAD + wrap.scrollTop) / RH) + 1, c: Math.floor((px - GUT + wrap.scrollLeft) / CW) + 1 };
  }
  wrap.addEventListener('scroll', schedule, { passive: true });
  canvas.addEventListener('click', (e) => { const p = cellAt(e); if (p && p.r <= lastRow && p.c <= lastCol) { wrap.focus(); A.selectCell(A.S.sheet, p.r, p.c); } });
  wrap.addEventListener('keydown', (e) => {
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!d) return; e.preventDefault();
    const s = A.S.sel && A.S.sel.sheet === A.S.sheet ? A.S.sel : null;
    // the first key press selects the first cell of the sheet; after that the selection moves and the view follows it
    const r = s ? Math.max(1, Math.min(lastRow, s.r + d[0])) : Math.min(info.minR, lastRow), c = s ? Math.max(1, Math.min(lastCol, s.c + d[1])) : Math.min(info.minC, lastCol);
    reveal(r, c, false); draw(); A.selectCell(A.S.sheet, r, c);
  });
  const ro = new ResizeObserver(() => { sizeCanvas(); draw(); ensure(); }); ro.observe(wrap);
  sizeCanvas();

  function reveal(r, c, center) {
    const x = GUT + (c - 1) * CW, y = HEAD + (r - 1) * RH;
    if (center || x - wrap.scrollLeft < GUT || x + CW - wrap.scrollLeft > W) wrap.scrollLeft = Math.max(0, x - W / 2 + CW / 2 - GUT);
    if (center || y - wrap.scrollTop < HEAD || y + RH - wrap.scrollTop > Hh) wrap.scrollTop = Math.max(0, y - Hh / 2 + RH / 2 - HEAD);
  }
  const first = A.S.sel && A.S.sel.sheet === A.S.sheet ? A.S.sel : null;
  if (first) reveal(first.r, first.c, true);
  draw(); ensure();
  return {
    destroy() { gen++; ro.disconnect(); cancelAnimationFrame(raf); },
    redraw() { draw(); }, // selection changed: repaint only
    refresh() { ensure(true); }, // data changed (a risk was dismissed): fetch fresh cells, keep showing the old ones meanwhile
    focusCell(r, c, center) { reveal(r, c, center); draw(); ensure(); },
  };
}
