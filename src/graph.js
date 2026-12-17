'use strict';
// The dependency graph. Cells that hold the same formula (in R1C1 form) and touch each other are merged
// into a BLOCK; numeric constants that formulas read become INPUT blocks. Edges go from a block to every
// block it reads. That is what keeps a 200,000-formula sheet down to a handful of nodes.
//
// Roles:  input (constant read by formulas) · calc (formula read by other blocks)
//         output (formula nothing reads) · unused (numeric constant nothing reads)

const { MAX_ROW, MAX_COL, cellKey } = require('./addr');
const { resolveRefs, describeGroup, instantiate, bboxOver } = require('./analyze');

// ---- spatial index (bucketed grid of rectangles) --------------------------
class RectIndex {
  constructor() { this.m = new Map(); this.n = 0; }
  add(r1, r2, c1, c2, payload) {
    const item = { r1, r2, c1, c2, p: payload };
    this.n++;
    for (let br = r1 >> 8; br <= r2 >> 8; br++) for (let bc = c1 >> 4; bc <= c2 >> 4; bc++) {
      const k = br * 1024 + bc;
      const a = this.m.get(k);
      if (a) a.push(item); else this.m.set(k, [item]);
    }
  }
  query(r1, r2, c1, c2, fn) {
    const seen = new Set();
    for (let br = r1 >> 8; br <= r2 >> 8; br++) for (let bc = c1 >> 4; bc <= c2 >> 4; bc++) {
      const a = this.m.get(br * 1024 + bc);
      if (!a) continue;
      for (const it of a) {
        if (seen.has(it)) continue;
        seen.add(it);
        if (it.r1 <= r2 && it.r2 >= r1 && it.c1 <= c2 && it.c2 >= c1) fn(it.p, it);
      }
    }
  }
}

function buildModel(wb) {
  const blocks = [];
  const sheetBlocks = wb.sheets.map(() => []);
  const refCache = new Map();

  const groupRefs = (gi, sheet) => {
    const key = gi * 4096 + sheet;
    let r = refCache.get(key);
    if (!r) { const grp = wb.groups[gi];
    r = grp.bad ? [] : resolveRefs(wb, grp.ast, sheet, 0, describeGroup(grp)); refCache.set(key, r); }
    return r;
  };

  for (const g of wb.groups) describeGroup(g);

  // ---- 1. formula blocks -----------------------------------------------------
  for (const sh of wb.sheets) {
    const runs = new Map(); // "g|r1|r2" -> [{c}]
    for (const cell of sh.cells.values()) {
      if (cell.g < 0 || cell.ghost) continue;
      if (cell.arr) {
        const b = newBlock({ sheet: sh.index, kind: 'array', r1: cell.r, c1: cell.c, r2: cell.arr.r2, c2: cell.arr.c2, g: cell.g, count: 1 });
        for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const o = sh.get(r, c); if (o) o.b = b.id; }
        continue;
      }
      const above = sh.get(cell.r - 1, cell.c);
      if (above && above.g === cell.g && !above.ghost && !above.arr) continue; // not the top of a run
      let r2 = cell.r;
      for (;;) {
        const nx = sh.get(r2 + 1, cell.c);
        if (nx && nx.g === cell.g && !nx.ghost && !nx.arr) r2++; else break;
      }
      const key = cell.g + '|' + cell.r + '|' + r2;
      const a = runs.get(key);
      if (a) a.push(cell.c); else runs.set(key, [cell.c]);
    }
    for (const [key, cols] of runs) {
      const [g, r1, r2] = key.split('|').map(Number);
      cols.sort((a, b) => a - b);
      let start = cols[0], prev = cols[0];
      const flush = (a, b) => {
        const blk = newBlock({ sheet: sh.index, kind: 'formula', r1, c1: a, r2, c2: b, g, count: (r2 - r1 + 1) * (b - a + 1) });
        for (let r = r1; r <= r2; r++) for (let c = a; c <= b; c++) sh.get(r, c).b = blk.id;
      };
      for (let i = 1; i < cols.length; i++) {
        if (cols[i] === prev + 1) { prev = cols[i]; continue; }
        flush(start, prev); start = prev = cols[i];
      }
      flush(start, prev);
    }
  }

  function newBlock(b) {
    b.id = blocks.length;
    b.role = null; b.reads = new Map(); b.readBy = new Set(); b.selfLoop = false; b.refs = [];
    blocks.push(b);
    sheetBlocks[b.sheet].push(b);
    return b;
  }

  // ---- 2. what each formula block reads (hull rectangles) ------------------
  const readRects = wb.sheets.map(() => []); // per target sheet: {r1,r2,c1,c2, block, t}
  for (const b of blocks) {
    if (b.g < 0) continue;
    for (const t of groupRefs(b.g, b.sheet)) {
      if (t.sh < 0) continue;
      const hull = b.kind === 'array' ? bboxOver(t, b.r1, b.r1, b.c1, b.c1) : bboxOver(t, b.r1, b.r2, b.c1, b.c2);
      b.refs.push({ t, hull });
      readRects[t.sh].push({ hull, block: b, t });
    }
  }

  // ---- 3. which constant cells get read ------------------------------------------
  const colIntervals = wb.sheets.map((sh) => {
    const per = new Map(); // col -> [[r1,r2]]
    for (const it of readRects[sh.index]) {
      const [r1, r2, c1, c2] = it.hull;
      const rr1 = Math.max(r1, sh.minR), rr2 = Math.min(r2, sh.maxR);
      if (rr1 > rr2) continue;
      for (let c = Math.max(c1, sh.minC); c <= Math.min(c2, sh.maxC); c++) {
        const a = per.get(c);
        if (a) a.push([rr1, rr2]); else per.set(c, [[rr1, rr2]]);
      }
    }
    for (const [c, arr] of per) {
      arr.sort((x, y) => x[0] - y[0]);
      const merged = [arr[0].slice()];
      for (let i = 1; i < arr.length; i++) {
        const last = merged[merged.length - 1];
        if (arr[i][0] <= last[1] + 1) { if (arr[i][1] > last[1]) last[1] = arr[i][1]; } else merged.push(arr[i].slice());
      }
      per.set(c, merged);
    }
    return per;
  });
  const isRead = (sheet, r, c) => {
    const arr = colIntervals[sheet].get(c);
    if (!arr) return false;
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (r < arr[m][0]) hi = m - 1; else if (r > arr[m][1]) lo = m + 1; else return true;
    }
    return false;
  };

  // ---- 4. constant (input) blocks --------------------------------------------------
  const classOf = (cell, sheet) => {
    if (cell.g >= 0 || cell.ghost) return null;
    if (cell.k === 'n' || cell.k === 'b') return (isRead(sheet, cell.r, cell.c) ? 'n1' : 'n0');
    if (cell.k === 't' || cell.k === 'e') return isRead(sheet, cell.r, cell.c) ? 't1' : null; // plain text labels are not nodes
    return null;
  };
  for (const sh of wb.sheets) {
    const runs = new Map();
    for (const cell of sh.cells.values()) {
      const cls = classOf(cell, sh.index);
      if (!cls) continue;
      const above = sh.get(cell.r - 1, cell.c);
      if (above && classOf(above, sh.index) === cls) continue;
      let r2 = cell.r;
      for (;;) {
        const nx = sh.get(r2 + 1, cell.c);
        if (nx && classOf(nx, sh.index) === cls) r2++; else break;
      }
      const key = cls + '|' + cell.r + '|' + r2;
      const a = runs.get(key);
      if (a) a.push(cell.c); else runs.set(key, [cell.c]);
    }
    for (const [key, cols] of runs) {
      const [cls, r1s, r2s] = key.split('|');
      const r1 = +r1s, r2 = +r2s;
      cols.sort((a, b) => a - b);
      let start = cols[0], prev = cols[0];
      const flush = (a, b) => {
        const blk = newBlock({ sheet: sh.index, kind: 'const', r1, c1: a, r2, c2: b, g: -1, count: (r2 - r1 + 1) * (b - a + 1), cls });
        for (let r = r1; r <= r2; r++) for (let c = a; c <= b; c++) sh.get(r, c).b = blk.id;
      };
      for (let i = 1; i < cols.length; i++) {
        if (cols[i] === prev + 1) { prev = cols[i]; continue; }
        flush(start, prev); start = prev = cols[i];
      }
      flush(start, prev);
    }
  }

  // ---- 5. spatial index over blocks and over read rectangles -------------------
  const blockIndex = wb.sheets.map(() => new RectIndex());
  for (const b of blocks) blockIndex[b.sheet].add(b.r1, b.r2, b.c1, b.c2, b);
  const readIndex = wb.sheets.map(() => new RectIndex());
  for (let s = 0; s < wb.sheets.length; s++) {
    const sh = wb.sheets[s];
    for (const it of readRects[s]) {
      const [r1, r2, c1, c2] = it.hull;
      const a = Math.max(r1, 1), b = Math.min(r2, Math.max(sh.maxR, 1)), c = Math.max(c1, 1), d = Math.min(c2, Math.max(sh.maxC, 1));
      if (a > b || c > d) continue;
      readIndex[s].add(a, b, c, d, it);
    }
  }

  // ---- 6. edges: block -> blocks it reads ---------------------------------------------
  for (const b of blocks) {
    for (const { t, hull } of b.refs) {
      const sh = wb.sheets[t.sh];
      const r1 = Math.max(hull[0], sh.minR === Infinity ? 1 : sh.minR), r2 = Math.min(hull[1], sh.maxR);
      const c1 = Math.max(hull[2], sh.minC === Infinity ? 1 : sh.minC), c2 = Math.min(hull[3], sh.maxC);
      if (r1 > r2 || c1 > c2) continue;
      blockIndex[t.sh].query(r1, r2, c1, c2, (T) => {
        if (T === b) { b.selfLoop = true; return; }
        b.reads.set(T.id, (b.reads.get(T.id) || 0) + 1);
        T.readBy.add(b.id);
      });
    }
  }

  // ---- 7. roles -----------------------------------------------------------------------------
  for (const b of blocks) {
    if (b.kind === 'const') b.role = b.cls === 'n0' ? 'unused' : 'input';
    else b.role = b.readBy.size > 0 ? 'calc' : 'output';
  }
  // a block only a *different cell of itself* reads (running total) is still the output if nothing else reads it

  const model = { wb, blocks, sheetBlocks, blockIndex, readIndex, readRects, groupRefs, isRead };
  model.blockAt = (sheet, r, c) => { const cell = wb.sheets[sheet].get(r, c); return cell && cell.b >= 0 ? blocks[cell.b] : null; };
  model.precedentsOfCell = (sheet, r, c) => precedentsOfCell(model, sheet, r, c);
  model.dependentsOfRect = (sheet, r1, r2, c1, c2) => dependentsOfRect(model, sheet, r1, r2, c1, c2);
  model.sheetEdges = () => sheetEdges(model);
  return model;
}

/** What the formula in this cell reads: [{t, sh, rect:[r1,r2,c1,c2]}] */
function precedentsOfCell(model, sheet, r, c) {
  const cell = model.wb.sheets[sheet].get(r, c);
  if (!cell || cell.b < 0) return [];
  const b = model.blocks[cell.b];
  if (b.g < 0) return [];
  const [ar, ac] = b.kind === 'array' ? [b.r1, b.c1] : [r, c];
  return model.groupRefs(b.g, b.sheet).map((t) => ({ t, sh: t.sh, rect: instantiate(t, ar, ac) }));
}

// positions r' in [R1,R2] for which the referenced interval touches [t1,t2] (both ends monotone in r')
function solveDim(R1, R2, aAbs, a, bAbs, b, t1, t2) {
  const lo = (x) => Math.min(aAbs ? a : x + a, bAbs ? b : x + b);
  const hi = (x) => Math.max(aAbs ? a : x + a, bAbs ? b : x + b);
  let L = R1, H = R2;
  // smallest x with hi(x) >= t1
  if (hi(R2) < t1) return null;
  { let l = R1, h = R2; while (l < h) { const m = (l + h) >> 1; if (hi(m) >= t1) h = m; else l = m + 1; } L = l; }
  if (lo(R1) > t2) return null;
  { let l = R1, h = R2; while (l < h) { const m = (l + h + 1) >> 1; if (lo(m) <= t2) l = m; else h = m - 1; } H = l; }
  return L <= H ? [L, H] : null;
}

/** Formula cells (as rectangles inside blocks) that read any cell of the given rectangle. */
function dependentsOfRect(model, sheet, r1, r2, c1, c2) {
  const out = [];
  model.readIndex[sheet].query(r1, r2, c1, c2, (it) => {
    const b = it.block, t = it.t;
    if (b.kind === 'array') {
      const [a, z, x, y] = instantiate(t, b.r1, b.c1);
      if (a <= r2 && z >= r1 && x <= c2 && y >= c1) out.push({ block: b, t, rect: [b.r1, b.r2, b.c1, b.c2] });
      return;
    }
    const rows = solveDim(b.r1, b.r2, t.r1a, t.r1, t.r2a, t.r2, r1, r2);
    const cols = rows && solveDim(b.c1, b.c2, t.c1a, t.c1, t.c2a, t.c2, c1, c2);
    if (rows && cols) out.push({ block: b, t, rect: [rows[0], rows[1], cols[0], cols[1]] });
  });
  return out;
}

function sheetEdges(model) {
  const m = new Map();
  for (const b of model.blocks) {
    for (const { t } of b.refs) {
      if (t.sh === b.sheet) continue;
      const k = t.sh * 4096 + b.sheet;
      m.set(k, (m.get(k) || 0) + b.count);
    }
  }
  return [...m].map(([k, n]) => ({ from: Math.floor(k / 4096), to: k % 4096, count: n })); // from = sheet read, to = sheet that reads it
}

module.exports = { buildModel, RectIndex, solveDim };
