// The sheet map: the blocks of one sheet drawn on a pannable, zoomable canvas, roughly where they sit in the grid.
// Fill style says what a block is (input / calculation / output / unused); a coloured outline says it has a risk.
import { h, clear } from './dom.js';
import { get } from './api.js';

const KX = 10, KY = 22; // pixels per layout unit, horizontally and vertically
const COL = { input: '#bfeeff', calc: '#3fe0ff', output: '#38f0c3', unused: '#51697a' };
const SEV = [null, '#7fa8ff', '#ffb347', '#ff5b72'];

export async function mountSheetMap(stage, A, stale = () => false) {
  clear(stage).appendChild(h('div', { class: 'loading' }, 'Mapping the sheet…'));
  const data = await get(`/api/sheet/${A.S.sheet}/map`);
  if (stale()) return null;
  clear(stage);
  const blocks = data.blocks, byId = new Map(blocks.map((b) => [b.id, b]));
  const nbr = new Map(); // id -> ids directly connected
  for (const [a, b] of data.edges) { (nbr.get(a) || nbr.set(a, new Set()).get(a)).add(b); (nbr.get(b) || nbr.set(b, new Set()).get(b)).add(a); }
  const canvas = h('canvas', { class: 'map', tabindex: '0', 'aria-label': `Map of sheet ${data.sheet.name}` });
  const tip = h('div', { class: 'tip', style: 'display:none' });
  const legend = h('div', { class: 'legend' },
    ...[['input', 'input'], ['calc', 'calculation'], ['output', 'result'], ['unused', 'unused']].map(([c, t]) => h('span', null, h('span', { class: 'sw ' + c }), t)),
    h('span', null, h('span', { style: 'color:#ff5b72' }, '● '), 'risk outline'));
  const traceBtn = h('button', { class: 'btn small', style: 'display:none', onclick: () => A.clearTrace() }, 'Clear highlight');
  const zoomBtn = (t, f, label) => h('button', { class: 'btn small', 'aria-label': label, title: label, onclick: f }, t);
  const toolbar = h('div', { class: 'toolbar' }, legend, zoomBtn('+', () => zoomAt(1.3), 'Zoom in'), zoomBtn('−', () => zoomAt(1 / 1.3), 'Zoom out'), zoomBtn('Fit', fit, 'Fit the whole sheet'), traceBtn);
  const hint = h('div', { class: 'hint' }, blocks.length ? 'Drag to pan, scroll to zoom, click a block for details. Keyboard: arrows pan, + and - zoom, n and p step through blocks.' : 'This sheet has no formulas or inputs that formulas use.');
  const wrap = h('div', { class: 'canvaswrap' }, canvas, toolbar, tip, hint);
  stage.appendChild(wrap);
  if (data.truncated) hint.textContent = `Showing the first ${blocks.length.toLocaleString()} of ${data.totalBlocks.toLocaleString()} blocks.`;

  const ctx = canvas.getContext('2d');
  let W = 1, Hh = 1, dpr = 1, z = 1, tx = 0, ty = 0, hover = null, raf = 0, dragging = null;
  const worldW = data.width * KX, worldH = data.height * KY;

  function resize() {
    dpr = window.devicePixelRatio || 1; W = canvas.clientWidth; Hh = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(Hh * dpr)); draw();
  }
  function fit() {
    if (!blocks.length) return;
    const fitW = (W - 80) / Math.max(worldW, 1), fitH = (Hh - 110) / Math.max(worldH, 1);
    // a very tall sheet would shrink to a thin strip, so let it run off the bottom (up to ~4x taller than the screen)
    z = Math.max(0.05, Math.min(1.6, fitW, Math.max(fitH, 4 * fitH > fitW ? fitW : 4 * fitH)));
    tx = (W - worldW * z) / 2; ty = worldH * z > Hh - 110 ? 70 : Math.max(60, (Hh - worldH * z) / 2); draw();
  }
  function zoomAt(f, cx = W / 2, cy = Hh / 2) {
    const nz = Math.max(0.04, Math.min(8, z * f)); f = nz / z;
    tx = cx - (cx - tx) * f; ty = cy - (cy - ty) * f; z = nz; draw();
  }
  const rectOf = (b) => ({ x: tx + b.x * KX * z, y: ty + b.y * KY * z, w: Math.max(b.w * KX * z, 6), h: Math.max(b.h * KY * z, 6) });
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  const trace = () => A.S.trace && A.S.trace.set;
  function isDim(b) { const t = trace(); return !!t && !t.has(b.id); }
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, Hh);
    const sel = A.S.sel && A.S.sel.block !== undefined ? A.S.sel.block : null;
    const focus = new Set(); const f = sel !== null ? sel : (hover ? hover.id : null);
    if (f !== null) { focus.add(f); for (const n of nbr.get(f) || []) focus.add(n); }
    // arrows
    const showAll = data.edges.length <= 2500;
    ctx.lineWidth = 1;
    for (const [a, b] of data.edges) {
      const on = f !== null && (a === f || b === f);
      if (!on && !showAll) continue;
      const A_ = byId.get(a), B_ = byId.get(b); if (!A_ || !B_) continue;
      if (isDim(A_) || isDim(B_)) continue;
      const r1 = rectOf(A_), r2 = rectOf(B_);
      ctx.strokeStyle = on ? 'rgba(180,241,255,.95)' : 'rgba(63,224,255,.16)'; ctx.lineWidth = on ? 1.6 : 1;
      const x1 = r1.x + r1.w / 2, y1 = r1.y + r1.h / 2, x2 = r2.x + r2.w / 2, y2 = r2.y + r2.h / 2;
      if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > W || Math.max(y1, y2) < 0 || Math.min(y1, y2) > Hh) continue;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2); ctx.stroke();
      if (on) { const ang = Math.atan2(y2 - y1, x2 - x1); ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - 9 * Math.cos(ang - .4), y2 - 9 * Math.sin(ang - .4)); ctx.lineTo(x2 - 9 * Math.cos(ang + .4), y2 - 9 * Math.sin(ang + .4)); ctx.fill(); }
    }
    for (const b of blocks) {
      const r = rectOf(b);
      if (r.x > W || r.y > Hh || r.x + r.w < 0 || r.y + r.h < 0) continue;
      const col = COL[b.role] || COL.calc, dim = isDim(b) || (f !== null && !focus.has(b.id));
      ctx.globalAlpha = dim ? 0.28 : 1;
      ctx.fillStyle = b.role === 'input' ? 'rgba(191,238,255,.10)' : b.role === 'unused' ? 'rgba(81,105,122,.08)' : b.role === 'output' ? 'rgba(56,240,195,.14)' : 'rgba(63,224,255,.17)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = col; ctx.lineWidth = b.role === 'output' ? 2.2 : 1.4;
      ctx.setLineDash(b.role === 'input' ? [6, 4] : b.role === 'unused' ? [2, 4] : []);
      ctx.strokeRect(r.x + .5, r.y + .5, r.w - 1, r.h - 1); ctx.setLineDash([]);
      if (b.risk) { ctx.strokeStyle = SEV[b.risk]; ctx.lineWidth = 3; ctx.shadowColor = SEV[b.risk]; ctx.shadowBlur = blocks.length > 2000 ? 0 : 10; ctx.strokeRect(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5); ctx.shadowBlur = 0; }
      if (b.id === sel) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(r.x - 5, r.y - 5, r.w + 10, r.h + 10); }
      if (b.xin) { ctx.fillStyle = '#e5a7ff'; ctx.fillRect(r.x - 3, r.y + r.h / 2 - 6, 5, 12); }
      if (b.xout) { ctx.fillStyle = '#e5a7ff'; ctx.fillRect(r.x + r.w - 2, r.y + r.h / 2 - 6, 5, 12); }
      if (r.w > 46 && r.h > 16) {
        ctx.save(); ctx.beginPath(); ctx.rect(r.x + 3, r.y, r.w - 6, r.h); ctx.clip();
        ctx.fillStyle = '#d3e9f5'; ctx.font = '600 12px "Segoe UI", system-ui, sans-serif'; ctx.textBaseline = 'top';
        ctx.fillText(b.label || b.range, r.x + 6, r.y + 4);
        if (r.h > 36) { ctx.fillStyle = '#86a2b4'; ctx.font = '11px Consolas, monospace'; ctx.fillText(b.formula || b.value || '', r.x + 6, r.y + 20); }
        if (r.h > 52) { ctx.fillStyle = '#51697a'; ctx.fillText(`${b.range} · ${b.count > 1 ? b.count + ' cells' : '1 cell'}`, r.x + 6, r.y + 36); }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    traceBtn.style.display = A.S.trace ? '' : 'none';
  }
  function hit(px, py) {
    for (let i = blocks.length - 1; i >= 0; i--) { const r = rectOf(blocks[i]); if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return blocks[i]; }
    return null;
  }
  const roleWord = { input: 'Input (typed in)', calc: 'Calculation', output: 'Result (nothing reads it)', unused: 'Unused zeros' };
  let tipFor = null;
  function showTip(b, px, py) {
    if (tipFor !== b) { tipFor = b; fillTip(b); }
    tip.style.display = '';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.max(4, Math.min(px + 14, W - tw - 4)) + 'px';
    tip.style.top = Math.max(4, py + 14 + th > Hh - 4 ? py - th - 14 : py + 14) + 'px';
  }
  function fillTip(b) {
    clear(tip).appendChild(h('div', { class: 't' }, b.label || b.range));
    tip.appendChild(h('div', { class: 'dim' }, `${roleWord[b.role] || b.role} · ${b.range}${b.count > 1 ? ` · ${b.count.toLocaleString()} cells` : ''}`));
    if (b.formula) tip.appendChild(h('div', { class: 'f' }, b.formula)); else if (b.value) tip.appendChild(h('div', { class: 'f' }, b.value));
    if (b.risk) tip.appendChild(h('div', { style: 'color:' + SEV[b.risk] }, ['', 'Low', 'Medium', 'High'][b.risk] + ' risk here'));
    const names = (ids) => ids.map((i) => A.S.overview.sheets[i] && A.S.overview.sheets[i].name).filter(Boolean).join(', ');
    if (b.xin) tip.appendChild(h('div', { class: 'dim' }, 'reads from: ' + names(b.xin)));
    if (b.xout) tip.appendChild(h('div', { class: 'dim' }, 'used by: ' + names(b.xout)));
  }

  let moved = 0;
  const endDrag = () => { dragging = null; canvas.classList.remove('grabbing'); };
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; canvas.setPointerCapture(e.pointerId); dragging = { x: e.clientX, y: e.clientY, tx, ty }; moved = 0; canvas.classList.add('grabbing'); });
  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    if (dragging) { const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y; moved = Math.max(moved, Math.abs(dx) + Math.abs(dy)); tx = dragging.tx + dx; ty = dragging.ty + dy; tip.style.display = 'none'; tipFor = null; schedule(); return; }
    const b = hit(px, py);
    if (b !== hover) { hover = b; schedule(); }
    if (b) showTip(b, px, py); else { tip.style.display = 'none'; tipFor = null; }
  });
  canvas.addEventListener('pointerup', (e) => {
    canvas.classList.remove('grabbing'); const was = dragging; dragging = null;
    if (!was || moved > 4) return;
    const rect = canvas.getBoundingClientRect(), b = hit(e.clientX - rect.left, e.clientY - rect.top);
    if (b) A.selectBlock(b.id); else A.deselect();
  });
  canvas.addEventListener('pointerleave', () => { if (!dragging) { hover = null; tip.style.display = 'none'; tipFor = null; schedule(); } });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const rect = canvas.getBoundingClientRect(); zoomAt(Math.exp(-(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY) * 0.0015), e.clientX - rect.left, e.clientY - rect.top); }, { passive: false });
  let cursor = -1;
  const step = (d) => { if (!blocks.length) return; cursor = (cursor + d + blocks.length) % blocks.length; A.selectBlock(blocks[cursor].id); };
  canvas.addEventListener('keydown', (e) => { const pan = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key]; if (pan) { e.preventDefault(); tx += pan[0]; ty += pan[1]; draw(); } else if (e.key === 'n') step(1); else if (e.key === 'p') step(-1); else if (e.key === '+' || e.key === '=') zoomAt(1.3); else if (e.key === '-') zoomAt(1 / 1.3); else if (e.key === '0') fit(); else if (e.key === 'Escape') A.deselect(); });
  const ro = new ResizeObserver(() => { const first = W === 1; resize(); if (first) fit(); });
  ro.observe(canvas);

  return {
    destroy() { ro.disconnect(); cancelAnimationFrame(raf); },
    redraw: draw,
    // a risk was dismissed or restored: fetch the fresh risk flags and repaint
    async reload() { try { const d = await get(`/api/sheet/${A.S.sheet}/map`); for (const nb of d.blocks) { const b = byId.get(nb.id); if (b) b.risk = nb.risk; } tipFor = null; draw(); } catch (e) { /* keep the old picture */ } },
    focusBlock(id) {
      const b = byId.get(id); if (!b) return;
      const r = rectOf(b);
      if (r.x < 20 || r.y < 60 || r.x + r.w > W - 20 || r.y + r.h > Hh - 20) { tx += W / 2 - (r.x + r.w / 2); ty += Hh / 2 - (r.y + r.h / 2); }
      draw();
    },
  };
}
