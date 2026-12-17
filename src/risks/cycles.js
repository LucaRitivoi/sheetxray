'use strict';
// Circular references: cells that depend on themselves, directly or through others.
// Cheap first pass on blocks (a cycle must show up as a loop between blocks, or a block reading itself),
// then an exact pass on the individual cells of only those suspicious blocks.

const { makeRisk } = require('./util');
const { instantiate } = require('../analyze');
const { addr } = require('../addr');

const EDGE_BUDGET = 6000000; // give up (quietly) on absurd models rather than hang

// iterative Tarjan: nodes are 0..n-1, succ(i) -> array of node ids. Returns list of components.
function tarjan(n, succ) {
  const index = new Int32Array(n).fill(-1), low = new Int32Array(n), onStack = new Uint8Array(n);
  const stack = [], comps = [];
  let counter = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    const work = [{ v: s, it: succ(s), i: 0 }];
    index[s] = low[s] = counter++; stack.push(s); onStack[s] = 1;
    while (work.length) {
      const f = work[work.length - 1];
      if (f.i < f.it.length) {
        const w = f.it[f.i++];
        if (index[w] === -1) {
          index[w] = low[w] = counter++; stack.push(w); onStack[w] = 1;
          work.push({ v: w, it: succ(w), i: 0 });
        } else if (onStack[w]) low[f.v] = Math.min(low[f.v], index[w]);
      } else {
        if (low[f.v] === index[f.v]) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack[w] = 0; comp.push(w); } while (w !== f.v);
          comps.push(comp);
        }
        work.pop();
        if (work.length) { const p = work[work.length - 1]; low[p.v] = Math.min(low[p.v], low[f.v]); }
      }
    }
  }
  return comps;
}

function circularReferences(model) {
  const wb = model.wb;
  const fblocks = model.blocks.filter((b) => b.g >= 0);
  if (!fblocks.length) return [];
  // ---- pass 1: blocks ------------------------------------------------------------------------
  const bidx = new Map(fblocks.map((b, i) => [b.id, i]));
  const bcomps = tarjan(fblocks.length, (i) => {
    const out = [];
    for (const id of fblocks[i].reads.keys()) { const j = bidx.get(id); if (j !== undefined) out.push(j); }
    return out;
  });
  const candidate = new Set();
  for (const comp of bcomps) {
    if (comp.length > 1) comp.forEach((i) => candidate.add(fblocks[i].id));
    else if (fblocks[comp[0]].selfLoop) candidate.add(fblocks[comp[0]].id);
  }
  if (!candidate.size) return [];

  // ---- pass 2: cells of the candidate blocks ------------------------------------------------------
  const nodes = [], nodeOf = new Map();
  for (const id of candidate) {
    const b = model.blocks[id];
    const sh = wb.sheets[b.sheet];
    if (b.kind === 'array') { const c = sh.get(b.r1, b.c1); nodeOf.set(c, nodes.length); nodes.push(c); continue; }
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const cell = sh.get(r, c); nodeOf.set(cell, nodes.length); nodes.push(cell); }
  }
  let budget = EDGE_BUDGET, selfEdge = new Set(), gaveUp = false;
  const succ = (i) => {
    const cell = nodes[i];
    const b = model.blocks[cell.b];
    const out = [];
    for (const t of model.groupRefs(b.g, b.sheet)) {
      if (t.sh < 0) continue;
      const [r1, r2, c1, c2] = instantiate(t, b.kind === 'array' ? b.r1 : cell.r, b.kind === 'array' ? b.c1 : cell.c);
      const sh = wb.sheets[t.sh];
      if (r1 === r2 && c1 === c2) {
        const x = sh.get(r1, c1);
        const j = x && nodeOf.get(x.arr || x.ghost ? sh.get(x.arr ? x.r : x.r, x.c) : x);
        if (j !== undefined) { out.push(j); if (j === i) selfEdge.add(i); }
        continue;
      }
      model.blockIndex[t.sh].query(r1, r2, c1, c2, (T) => {
        if (!candidate.has(T.id) || T.g < 0) return;
        const a = Math.max(r1, T.r1), z = Math.min(r2, T.r2), x = Math.max(c1, T.c1), y = Math.min(c2, T.c2);
        if (T.kind === 'array') { const j = nodeOf.get(sh.get(T.r1, T.c1)); if (j !== undefined) { out.push(j); if (j === i) selfEdge.add(i); } return; }
        for (let rr = a; rr <= z; rr++) for (let cc = x; cc <= y; cc++) {
          if (--budget < 0) { gaveUp = true; return; }
          const j = nodeOf.get(sh.get(rr, cc));
          if (j !== undefined) { out.push(j); if (j === i) selfEdge.add(i); }
        }
      });
      if (gaveUp) return out;
    }
    return out;
  };
  const comps = tarjan(nodes.length, succ).filter((comp) => comp.length > 1 || selfEdge.has(comp[0]));
  if (!comps.length) return [];

  // one risk for all the per-column / per-row loops that involve the same blocks
  const groups = new Map();
  for (const comp of comps) {
    const key = [...new Set(comp.map((i) => nodes[i].b))].sort((a, b) => a - b).join(',');
    const a = groups.get(key);
    if (a) a.push(comp); else groups.set(key, [comp]);
  }
  const out = [];
  for (const [, list] of groups) {
    const cells = list.flatMap((comp) => comp.map((i) => nodes[i]));
    const first = list[0];
    const sheet = model.blocks[nodes[first[0]].b].sheet;
    const same = cells.filter((c) => model.blocks[c.b].sheet === sheet);
    const r1 = Math.min(...same.map((c) => c.r)), r2 = Math.max(...same.map((c) => c.r));
    const c1 = Math.min(...same.map((c) => c.c)), c2 = Math.max(...same.map((c) => c.c));
    const sample = first.slice().sort((a, b) => nodes[a].r - nodes[b].r || nodes[a].c - nodes[b].c).slice(0, 5).map((i) => addr(nodes[i].r, nodes[i].c));
    out.push(makeRisk(model, {
      check: 'circular-reference', severity: 'high', sheet, r1, c1, r2, c2, count: cells.length,
      cells: cells.slice(0, 20).map((c) => ({ r: c.r, c: c.c })),
      title: 'Circular reference',
      what: `${cells.length} cell${cells.length > 1 ? 's' : ''} depend on each other in a loop (for example ${sample.join(', ')}${first.length > 5 ? ' …' : ''}), so each one needs its own answer before it can be calculated.`,
      why: 'Excel cannot settle a circular calculation: it warns, or quietly shows 0 or the last value it had. Anything built on these cells is unreliable.',
    }));
  }
  return out;
}

module.exports = { circularReferences, tarjan };
