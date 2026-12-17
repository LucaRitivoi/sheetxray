'use strict';
// Everything the HUD asks for, as plain JSON-able objects built from the analysis result.
// No HTTP in here, so it can be tested directly. All numbers coming from the browser are validated first.

const { addr, rangeText, colToLetters, MAX_ROW, MAX_COL } = require('./addr');
const { formatValue } = require('./format');
const { instantiate } = require('./analyze');
const { formulaText } = require('./risks/util');

const SEV_NUM = { low: 1, medium: 2, high: 3 };
const SEV_NAME = [null, 'low', 'medium', 'high'];
const MAX_GRID_CELLS = 6000;

function clampInt(v, lo, hi, dflt) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
}
const short = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function makeHud(result, { dismissed = [] } = {}) {
  const { wb, model, labeler, explainer, risks, summary } = result;
  const dismissedSet = new Set(dismissed.filter((id) => risks.some((r) => r.id === id)));
  const sheetOk = (i) => Number.isInteger(i) && i >= 0 && i < wb.sheets.length;

  // ---- which risks touch which blocks/cells ---------------------------------------------------------
  const riskByBlock = new Map(); // block id -> severity number (live risks only, recomputed on dismiss)
  const riskRects = wb.sheets.map(() => []);
  const riskIdsByBlock = new Map();
  function indexRisks() {
    riskByBlock.clear(); riskIdsByBlock.clear();
    riskRects.forEach((a) => { a.length = 0; });
    for (const r of risks) {
      if (dismissedSet.has(r.id)) continue;
      const n = SEV_NUM[r.severity];
      riskRects[r.sheetIndex].push({ r1: r.r1, r2: r.r2, c1: r.c1, c2: r.c2, n, id: r.id });
      const cells = r.cells && r.cells.length ? r.cells : [{ r: r.r1, c: r.c1 }];
      const seen = new Set();
      for (const c of cells) {
        const b = model.blockAt(r.sheetIndex, c.r, c.c);
        if (!b || seen.has(b.id)) continue;
        seen.add(b.id);
        riskByBlock.set(b.id, Math.max(riskByBlock.get(b.id) || 0, n));
        (riskIdsByBlock.get(b.id) || riskIdsByBlock.set(b.id, []).get(b.id)).push(r.id);
      }
    }
  }
  indexRisks();
  const publicRisk = (r) => ({
    id: r.id, check: r.check, severity: r.severity, sheet: r.sheet, sheetIndex: r.sheetIndex, range: r.range,
    title: r.title, what: r.what, why: r.why, todo: r.todo, count: r.count, r: r.cell.r, c: r.cell.c, dismissed: dismissedSet.has(r.id),
  });
  const liveRisks = () => risks.filter((r) => !dismissedSet.has(r.id));
  const countRisks = (list) => ({ high: list.filter((r) => r.severity === 'high').length, medium: list.filter((r) => r.severity === 'medium').length, low: list.filter((r) => r.severity === 'low').length });

  // ---- overview ------------------------------------------------------------------------------------------
  function overview() {
    const live = liveRisks();
    return {
      file: summary.file, sizeBytes: summary.sizeBytes, filePath: undefined,
      sheets: summary.sheets.map((s) => ({ ...s, risks: countRisks(live.filter((r) => r.sheetIndex === s.index)) })),
      formulaCount: summary.formulaCount, blockCount: summary.blockCount, inputBlockCount: summary.inputBlockCount,
      names: summary.names, tables: summary.tables, externalLinks: summary.externalLinks,
      hasMacros: summary.hasMacros, hasCharts: summary.hasCharts, hasPivots: summary.hasPivots,
      readFromCopy: summary.readFromCopy, openInExcel: summary.openInExcel, parseErrors: summary.parseErrors,
      risks: countRisks(live), dismissedCount: dismissedSet.size,
      health: healthOf(live), totalMs: summary.timings.totalMs,
      topRisks: live.slice(0, 8).map(publicRisk),
    };
  }
  function healthOf(live) {
    const n = (s) => live.filter((r) => r.severity === s).length;
    return Math.max(0, 100 - Math.min(60, 15 * n('high')) - Math.min(25, 5 * n('medium')) - Math.min(10, n('low')));
  }

  // ---- workbook map: sheets as panels, arrows from the sheet read to the sheet that reads --------------------
  function workbookMap() {
    const live = liveRisks();
    const edges = model.sheetEdges();
    // layers: longest chain of feeding sheets, with a guard for cycles between sheets
    const layer = wb.sheets.map(() => 0);
    for (let pass = 0; pass < wb.sheets.length; pass++) {
      let changed = false;
      for (const e of edges) if (e.from !== e.to && layer[e.to] < layer[e.from] + 1 && layer[e.from] + 1 < wb.sheets.length) { layer[e.to] = layer[e.from] + 1; changed = true; }
      if (!changed) break;
    }
    return {
      sheets: wb.sheets.map((s, i) => {
        const sum = summary.sheets[i];
        return { index: i, name: s.name, state: s.state, formulas: sum.formulas, blocks: sum.blocks, inputs: sum.inputs, layer: layer[i], risks: countRisks(live.filter((r) => r.sheetIndex === i)), cells: s.cells.size };
      }),
      edges,
    };
  }

  // ---- sheet map: blocks laid out roughly where they sit in the grid ---------------------------------------------
  // The grid is squeezed so huge blocks and empty stretches do not swallow the picture: every boundary
  // between blocks becomes a breakpoint, and long segments count for fewer units than their length.
  function compress(breakpoints, occupied, unit) {
    const pts = [...breakpoints].sort((a, b) => a - b);
    const pos = new Map();
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      pos.set(pts[i], acc);
      if (i + 1 < pts.length) {
        const len = pts[i + 1] - pts[i];
        const occ = occupied(pts[i], pts[i + 1]);
        const w = occ ? (len <= 12 ? len : 12 + Math.log2(len / 12) * 7) : Math.min(len, 1.5);
        acc += w * unit;
      }
    }
    return { pos, total: acc };
  }

  function sheetMap(si) {
    if (!sheetOk(si)) return null;
    const sheet = wb.sheets[si];
    const all = model.sheetBlocks[si];
    const blocks = all.length > 20000 ? all.slice(0, 20000) : all;
    const rowBreaks = new Set(), colBreaks = new Set();
    for (const b of blocks) { rowBreaks.add(b.r1); rowBreaks.add(b.r2 + 1); colBreaks.add(b.c1); colBreaks.add(b.c2 + 1); }
    const covered = (breaks, lo, hi, key1, key2) => blocks.some((b) => b[key1] < hi && b[key2] + 1 > lo);
    // occupancy per segment through a sweep (sorted interval coverage)
    const sweep = (key1, key2) => {
      const iv = blocks.map((b) => [b[key1], b[key2] + 1]).sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const x of iv) { const last = merged[merged.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else merged.push(x.slice()); }
      return (lo, hi) => merged.some(([a, b]) => a < hi && b > lo);
    };
    void covered;
    const Y = compress(rowBreaks, sweep('r1', 'r2'), 1);
    const X = compress(colBreaks, sweep('c1', 'c2'), 3);
    const out = blocks.map((b) => {
      const first = sheet.get(b.r1, b.c1);
      const x = X.pos.get(b.c1), y = Y.pos.get(b.r1);
      const o = {
        id: b.id, kind: b.kind, role: b.role, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, count: b.count,
        x, y, w: X.pos.get(b.c2 + 1) - x, h: Y.pos.get(b.r2 + 1) - y,
        label: labeler.block(b) || null, range: rangeText(b.r1, b.c1, b.r2, b.c2),
        risk: riskByBlock.get(b.id) || 0,
      };
      if (b.g >= 0 && first) o.formula = short(formulaText(model, first), 160);
      else if (first) o.value = short(formatValue(first, wb), 40);
      // other sheets this block reads from / that read it
      const xin = new Set(), xout = new Set();
      for (const { t } of b.refs) if (t.sh !== si && t.sh >= 0) xin.add(t.sh);
      for (const id of b.readBy) { const s = model.blocks[id].sheet; if (s !== si) xout.add(s); }
      if (xin.size) o.xin = [...xin];
      if (xout.size) o.xout = [...xout];
      return o;
    });
    const edges = [];
    for (const b of blocks) for (const id of b.reads.keys()) if (model.blocks[id].sheet === si && edges.length < 30000) edges.push([id, b.id]);
    return { sheet: { index: si, name: sheet.name, state: sheet.state }, blocks: out, edges, width: X.total, height: Y.total, truncated: all.length > blocks.length, totalBlocks: all.length };
  }

  // ---- the grid ---------------------------------------------------------------------------------------------------------------
  function gridInfo(si) {
    if (!sheetOk(si)) return null;
    const s = wb.sheets[si];
    return { sheet: { index: si, name: s.name, state: s.state }, maxR: Math.max(s.maxR, 1), maxC: Math.max(s.maxC, 1), minR: s.minR === Infinity ? 1 : s.minR, minC: s.minC === Infinity ? 1 : s.minC, hiddenRows: [...s.hiddenRows].slice(0, 5000), hiddenCols: s.hiddenCols };
  }

  function gridWindow(si, q) {
    if (!sheetOk(si)) return null;
    const s = wb.sheets[si];
    let r1 = clampInt(q.r1, 1, MAX_ROW, 1), c1 = clampInt(q.c1, 1, MAX_COL, 1);
    let r2 = clampInt(q.r2, r1, MAX_ROW, r1 + 40), c2 = clampInt(q.c2, c1, MAX_COL, c1 + 20);
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > MAX_GRID_CELLS) { r2 = Math.min(r2, r1 + 119); c2 = Math.min(c2, c1 + 49); }
    const rects = riskRects[si];
    const cells = [];
    for (let r = r1; r <= Math.min(r2, s.maxR); r++) {
      for (let c = c1; c <= Math.min(c2, s.maxC); c++) {
        const cell = s.get(r, c);
        if (!cell || (cell.k === 'z' && cell.g < 0)) continue;
        const b = cell.b >= 0 ? model.blocks[cell.b] : null;
        let role = b ? b.role : (cell.k === 't' ? 'label' : 'plain');
        if (cell.ghost) role = 'calc';
        let risk = 0;
        for (const x of rects) if (r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2 && x.n > risk) risk = x.n;
        cells.push({ r, c, v: short(formatValue(cell, wb), 28), k: cell.k, f: cell.g >= 0 ? 1 : 0, role, risk, b: cell.b });
      }
    }
    return { r1, c1, r2, c2, cells };
  }

  // ---- one cell or block, in detail --------------------------------------------------------------------------------------------
  function targetLabel(sh, rect) {
    const [r1, r2, c1, c2] = rect;
    const label = r1 === r2 && c1 === c2 ? labeler.cell(sh, r1, c1) : labeler.rect(sh, r1, r2, c1, c2);
    return label;
  }
  function relatedItem(sh, rect, extra = {}) {
    const [r1, r2, c1, c2] = rect;
    const single = r1 === r2 && c1 === c2;
    const sheet = wb.sheets[sh];
    const item = { sheet: sh, sheetName: sheet.name, r1, r2, c1, c2, label: targetLabel(sh, rect), range: rangeText(r1, c1, r2, c2), count: (r2 - r1 + 1) * (c2 - c1 + 1), ...extra };
    if (single) { const c = sheet.get(r1, c1); item.value = c ? short(formatValue(c, wb), 30) : ''; item.empty = !c || (c.k === 'z' && c.g < 0); }
    return item;
  }

  function clampRectToUsed(sh, rect) {
    const s = wb.sheets[sh];
    return [Math.max(rect[0], 1), Math.min(rect[1], Math.max(s.maxR, rect[0])), Math.max(rect[2], 1), Math.min(rect[3], Math.max(s.maxC, rect[2]))];
  }

  function cellDetail(si, r, c) {
    if (!sheetOk(si)) return null;
    if (!Number.isFinite(Number.parseInt(r, 10)) || !Number.isFinite(Number.parseInt(c, 10))) return null;
    r = clampInt(r, 1, MAX_ROW, 1); c = clampInt(c, 1, MAX_COL, 1);
    const sheet = wb.sheets[si];
    const cell = sheet.get(r, c);
    const b = cell && cell.b >= 0 ? model.blocks[cell.b] : null;
    const out = {
      sheet: si, sheetName: sheet.name, r, c, addr: addr(r, c), label: labeler.cell(si, r, c),
      value: cell ? formatValue(cell, wb) : '', kind: cell ? cell.k : 'z',
      role: b ? b.role : (cell && cell.k === 't' ? 'label' : cell ? 'plain' : 'empty'),
      formula: null, block: null, precedents: [], dependents: [], risks: [],
    };
    if (cell && cell.g >= 0) {
      const d = explainer.describe(si, r, c);
      if (d) out.formula = { a1: d.a1, lines: d.lines, english: d.english, functions: d.functions, unreadable: !!d.unreadable };
    }
    if (b) out.block = { id: b.id, kind: b.kind, role: b.role, range: rangeText(b.r1, b.c1, b.r2, b.c2), count: b.count, label: labeler.block(b) || null, r1: b.r1, c1: b.c1 };
    // what it reads
    const prec = model.precedentsOfCell(si, r, c);
    out.precedentCount = prec.length;
    out.precedents = prec.slice(0, 40).map((p) => relatedItem(p.sh, clampRectToUsed(p.sh, p.rect), p.t.via ? { via: p.t.via.replace(/^(name|table):/, '') } : {}));
    // what reads it
    const deps = model.dependentsOfRect(si, r, r, c, c);
    out.dependentCount = deps.length;
    out.dependents = deps.slice(0, 40).map((d) => relatedItem(d.block.sheet, d.rect, { blockId: d.block.id, blockLabel: labeler.block(d.block) || null }));
    const ids = new Set();
    for (const x of riskRects[si]) if (r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2) ids.add(x.id);
    out.risks = risks.filter((x) => ids.has(x.id)).map(publicRisk);
    return out;
  }

  function blockDetail(id) {
    id = Number.parseInt(id, 10);
    if (!Number.isInteger(id) || id < 0 || id >= model.blocks.length) return null; // out of range is an error, not a nearest match
    const b = model.blocks[id];
    const d = cellDetail(b.sheet, b.r1, b.c1);
    const rel = (ids) => [...ids].slice(0, 60).map((x) => { const o = model.blocks[x]; return { id: o.id, sheet: o.sheet, sheetName: wb.sheets[o.sheet].name, role: o.role, label: labeler.block(o) || null, range: rangeText(o.r1, o.c1, o.r2, o.c2), count: o.count, r1: o.r1, c1: o.c1 }; });
    return {
      ...d,
      blockInfo: { id: b.id, kind: b.kind, role: b.role, count: b.count, range: rangeText(b.r1, b.c1, b.r2, b.c2), label: labeler.block(b) || null, selfLoop: b.selfLoop, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2, sheet: b.sheet },
      reads: rel(b.reads.keys()),
      readBy: rel(b.readBy),
      risks: (riskIdsByBlock.get(b.id) || []).map((rid) => risks.find((x) => x.id === rid)).filter(Boolean).map(publicRisk),
    };
  }

  // ---- trace: everything upstream (back) or downstream (forward) ------------------------------------------------------------------
  function trace(q) {
    const dir = q.dir === 'fwd' ? 'fwd' : 'back';
    const seeds = new Set();
    if (q.block !== undefined) {
      const id = Number.parseInt(q.block, 10);
      if (!Number.isInteger(id) || id < 0 || id >= model.blocks.length) return null;
      seeds.add(id);
    } else {
      const si = Number.parseInt(q.sheet, 10);
      if (!sheetOk(si)) return null;
      if (!Number.isFinite(Number.parseInt(q.r, 10)) || !Number.isFinite(Number.parseInt(q.c, 10))) return null;
      const r = clampInt(q.r, 1, MAX_ROW, 1), c = clampInt(q.c, 1, MAX_COL, 1);
      const own = model.blockAt(si, r, c);
      if (own) seeds.add(own.id);
      if (dir === 'back') {
        for (const p of model.precedentsOfCell(si, r, c)) {
          const [r1, r2, c1, c2] = clampRectToUsed(p.sh, p.rect);
          model.blockIndex[p.sh].query(r1, r2, c1, c2, (T) => seeds.add(T.id));
        }
      } else for (const d of model.dependentsOfRect(si, r, r, c, c)) seeds.add(d.block.id);
    }
    if (!seeds.size) return { dir, ids: [], cells: 0, sheets: {} };
    const seen = new Set(seeds), queue = [...seeds];
    for (let i = 0; i < queue.length && seen.size < 100000; i++) {
      const b = model.blocks[queue[i]];
      const next = dir === 'back' ? b.reads.keys() : b.readBy;
      for (const n of next) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    const sheets = {};
    let cells = 0;
    for (const id of seen) { const b = model.blocks[id]; cells += b.count; sheets[wb.sheets[b.sheet].name] = (sheets[wb.sheets[b.sheet].name] || 0) + 1; }
    return { dir, ids: [...seen], cells, sheets, seeds: [...seeds] };
  }

  // where a defined name points, as { sheet, r, c } (A1 of the first sheet when it is not a plain reference)
  function nameTarget(text) {
    const m = /^\s*=?\s*(?:\x27((?:[^\x27]|\x27\x27)+)\x27|([^\x27!]+))!\$?([A-Za-z]{1,3})\$?(\d+)/.exec(String(text));
    if (m) {
      const nm = (m[1] ? m[1].replace(/\x27\x27/g, "\x27") : m[2]).toLowerCase();
      const s = wb.sheets.find((x) => x.name.toLowerCase() === nm);
      const col = [...m[3].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), row = +m[4];
      if (s && col <= MAX_COL && row <= MAX_ROW) return { sheet: s.index, r: row, c: col };
    }
    return { sheet: 0, r: 1, c: 1 };
  }

  // ---- search ------------------------------------------------------------------------------------------------------------------------
  function search(qRaw) {
    const q = String(qRaw || '').trim().slice(0, 80);
    if (!q) return [];
    const lq = q.toLowerCase();
    const out = [];
    const push = (o) => { if (out.length < 60) out.push(o); };
    // an address, optionally with a sheet: "B14" or "Budget!B14"
    const m = /^(?:(.+)!)?\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(q);
    if (m) {
      const col = [...m[2].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), row = +m[3];
      if (col <= MAX_COL && row <= MAX_ROW) {
        for (const s of wb.sheets) {
          if (m[1] && s.name.toLowerCase() !== m[1].replace(/^'|'$/g, '').toLowerCase()) continue;
          const cell = s.get(row, col);
          push({ type: 'address', title: `${s.name}!${addr(row, col)}`, sub: cell ? short(formatValue(cell, wb), 40) : '(empty)', sheet: s.index, r: row, c: col });
        }
      }
    }
    for (const s of wb.sheets) if (s.name.toLowerCase().includes(lq)) push({ type: 'sheet', title: s.name, sub: 'sheet', sheet: s.index, r: s.minR === Infinity ? 1 : s.minR, c: s.minC === Infinity ? 1 : s.minC });
    for (const n of wb.names) if (!n.name.startsWith('_xlnm') && n.name.toLowerCase().includes(lq)) push({ type: 'name', title: n.name, sub: `name · ${short(n.text, 50)}`, ...nameTarget(n.text) });
    // block labels
    for (const b of model.blocks) {
      if (out.length >= 60) break;
      const l = labeler.block(b);
      if (l && l.toLowerCase().includes(lq)) push({ type: 'label', title: l, sub: `${wb.sheets[b.sheet].name}!${rangeText(b.r1, b.c1, b.r2, b.c2)} · ${b.role}`, sheet: b.sheet, r: b.r1, c: b.c1, block: b.id });
    }
    // function names
    if (/^[A-Za-z][A-Za-z0-9.]*$/.test(q)) {
      const up = q.toUpperCase();
      for (const b of model.blocks) {
        if (out.length >= 60) break;
        if (b.g < 0) continue;
        const info = wb.groups[b.g].info;
        if (info && [...info.funcs].some((f) => f === up)) push({ type: 'function', title: `${up}(…)`, sub: `${wb.sheets[b.sheet].name}!${rangeText(b.r1, b.c1, b.r2, b.c2)}`, sheet: b.sheet, r: b.r1, c: b.c1, block: b.id });
      }
    }
    // values and text in cells
    let budget = 800000;
    outer: for (const s of wb.sheets) {
      for (const cell of s.cells.values()) {
        if (--budget < 0 || out.length >= 60) break outer;
        if (cell.g < 0 && (cell.k === 't' || cell.k === 'n') && String(cell.v).toLowerCase().includes(lq)) {
          push({ type: 'value', title: short(String(cell.v), 50), sub: `${s.name}!${addr(cell.r, cell.c)}`, sheet: s.index, r: cell.r, c: cell.c });
        }
      }
    }
    return out;
  }

  // ---- dismissing risks ------------------------------------------------------------------------------------------------------------------
  function setDismissed(id, on) {
    if (typeof id !== 'string' || !risks.some((r) => r.id === id)) return false;
    if (on) dismissedSet.add(id); else dismissedSet.delete(id);
    indexRisks();
    return true;
  }

  return {
    overview, workbookMap, sheetMap, gridInfo, gridWindow, cellDetail, blockDetail, trace, search, setDismissed,
    allRisks: () => risks.map(publicRisk), dismissedIds: () => [...dismissedSet],
    colLetters: colToLetters, instantiate,
  };
}

module.exports = { makeHud, SEV_NAME };
