// The workbook map: one panel per sheet, arrows from the sheet that feeds to the sheet that reads.
import { h, s, clear, plural } from './dom.js';
import { get } from './api.js';

const PW = 230, PH = 100, GX = 120, GY = 36, PAD = 40;

export async function renderWbMap(stage, A, stale = () => false) {
  clear(stage).appendChild(h('div', { class: 'loading' }, 'Drawing the map…'));
  const data = await get('/api/map');
  if (stale()) return;
  clear(stage);
  const layers = new Map();
  for (const sh of data.sheets) (layers.get(sh.layer) || layers.set(sh.layer, []).get(sh.layer)).push(sh);
  const pos = new Map();
  let maxX = 0, maxY = 0;
  for (const [layer, list] of layers) list.forEach((sh, i) => {
    const x = PAD + layer * (PW + GX), y = PAD + i * (PH + GY);
    pos.set(sh.index, { x, y }); maxX = Math.max(maxX, x + PW); maxY = Math.max(maxY, y + PH);
  });
  const W = maxX + PAD, H = maxY + PAD + 20;

  const edgeEls = [];
  const edges = data.edges.filter((e) => e.from !== e.to && pos.has(e.from) && pos.has(e.to)).map((e) => {
    const a = pos.get(e.from), b = pos.get(e.to), fwd = b.x > a.x;
    const x1 = fwd ? a.x + PW : a.x + PW / 2, y1 = fwd ? a.y + PH / 2 : a.y + PH;
    const x2 = fwd ? b.x : b.x + PW / 2, y2 = fwd ? b.y + PH / 2 : b.y + PH;
    const dx = fwd ? Math.max(40, (x2 - x1) / 2) : 0, dy = fwd ? 0 : 60;
    const d = `M${x1},${y1} C${x1 + dx},${y1 + dy} ${x2 - dx},${y2 + dy} ${x2},${y2}`;
    const label = `${e.count}`;
    const g = s('g', { class: 'edge' }, s('path', { d, 'marker-end': 'url(#arr)', 'stroke-width': Math.min(5, 1.2 + Math.log2(1 + e.count)) }),
      s('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 + (fwd ? -8 : 28), 'text-anchor': 'middle' }, `${label} ${e.count === 1 ? 'link' : 'links'}`),
      s('title', null, `${data.sheets[e.from].name} feeds ${data.sheets[e.to].name} (${plural(e.count, 'reference')})`));
    edgeEls.push({ g, e });
    return g;
  });

  const light = (idx, on) => edgeEls.forEach(({ g, e }) => {
    const hit = idx === null || e.from === idx || e.to === idx;
    g.classList.toggle('on', on && hit && idx !== null); g.classList.toggle('dim', on && !hit);
  });
  const panels = data.sheets.map((sh) => {
    const p = pos.get(sh.index);
    const badges = [['high', sh.risks.high], ['medium', sh.risks.medium], ['low', sh.risks.low]].filter(([, n]) => n);
    const open = () => A.openSheet(sh.index);
    return s('g', { class: 'panel' + (sh.state !== 'visible' ? ' hidden' : ''), tabindex: '0', role: 'button', 'aria-label': `Open sheet ${sh.name}`, transform: `translate(${p.x},${p.y})`,
      onclick: open, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } },
      onmouseenter: () => light(sh.index, true), onmouseleave: () => light(null, false), onfocus: () => light(sh.index, true), onblur: () => light(null, false) },
      s('rect', { width: PW, height: PH, rx: 12 }),
      s('text', { class: 'name', x: 16, y: 28 }, sh.name.length > 24 ? sh.name.slice(0, 23) + '…' : sh.name),
      s('text', { class: 'meta', x: 16, y: 50 }, sh.formulas ? `${sh.formulas.toLocaleString()} formulas · ${sh.blocks.toLocaleString()} blocks` : `${sh.cells.toLocaleString()} cells, no formulas`),
      s('text', { class: 'meta', x: 16, y: 68 }, sh.inputs ? `${plural(sh.inputs, 'input block')}` : (sh.state !== 'visible' ? `${sh.state} sheet` : '')),
      ...badges.map(([sev, n], i) => s('text', { class: 'badge ' + sev, x: 16 + i * 74, y: 88 }, `● ${n} ${sev}`)));
  });

  const svg = s('svg', { class: 'wbmap', width: Math.max(W, 600), height: Math.max(H, 300), viewBox: `0 0 ${Math.max(W, 600)} ${Math.max(H, 300)}`, role: 'group', 'aria-label': 'Workbook map' },
    s('defs', null, s('marker', { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z' }))),
    ...edges, ...panels);
  stage.appendChild(h('div', { class: 'svgwrap' }, svg));
  stage.appendChild(h('div', { class: 'hint' }, data.sheets.length === 1 ? 'One sheet. Click it to open its map.' : 'Arrows point from the sheet that feeds to the sheet that reads it. Click a sheet to open it.'));
}
