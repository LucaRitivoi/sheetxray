'use strict';
// Per-formula analysis. A "group" is one formula shape (R1C1 form) shared by many cells.
//  - resolveRefs(): turns the references in an AST into templates, relative to the cell they sit in
//  - describeGroup(): literals, functions, nesting depth, volatile calls, external links, #REF!

const { MAX_ROW, MAX_COL } = require('./addr');
const { parseFormula } = require('./formula/parse');
const { walk } = require('./formula/print');

// functions where a blank cell is a normal, expected input
const BLANK_FNS = new Set(['ISBLANK', 'COUNTBLANK', 'ISTEXT', 'ISNUMBER', 'ISERROR', 'ISERR', 'ISNA', 'ISLOGICAL', 'ISREF', 'ISFORMULA', 'ISNONTEXT', 'N', 'T', 'TYPE', 'ROW', 'COLUMN', 'ROWS', 'COLUMNS', 'CELL', 'ADDRESS', 'AREAS', 'SHEET', 'COUNTA', 'COUNT']);
// functions that read their arguments as numbers (text that looks like a number is silently ignored or breaks them)
const NUMERIC_FNS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'PRODUCT', 'MEDIAN', 'STDEV', 'STDEV.S', 'STDEV.P', 'VAR', 'VAR.S', 'VAR.P', 'SUMPRODUCT', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'ABS', 'SQRT', 'LARGE', 'SMALL', 'SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS']);
const VOLATILE = new Set(['INDIRECT', 'OFFSET', 'NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY', 'INFO', 'CELL']);

// A template: one reference, relative to the cell that holds the formula.
//   {sh, ext, r1, r1a, r2, r2a, c1, c1a, c2, c2a, kind, via}
//   *a = true means the number is an absolute row/column; otherwise it is an offset from the formula cell.
function tpl(sh, a, b, kind, via, ext) {
  return { sh, ext: ext || 0, r1: a.r, r1a: a.rAbs, c1: a.c, c1a: a.cAbs, r2: b.r, r2a: b.rAbs, c2: b.c, c2a: b.cAbs, kind, via: via || null };
}
const ABS = (r, c) => ({ r, rAbs: true, c, cAbs: true });

function resolveSheet(wb, spec, host) {
  if (!spec) return { list: [host], ext: 0 };
  if (spec.ext !== undefined) return { list: [-1], ext: spec.ext };
  const direct = wb.sheetIndex(spec.name);
  if (spec.to === undefined) {
    if (direct >= 0) return { list: [direct], ext: 0 };
    // an unquoted/quoted 3D name that arrived as one string: 'Q1:Q4'
    const i = spec.name.indexOf(':');
    if (i > 0) return between(wb, spec.name.slice(0, i), spec.name.slice(i + 1));
    return { list: [-1], ext: 0, missing: spec.name };
  }
  return between(wb, spec.name, spec.to);
}
function between(wb, a, b) {
  const i = wb.sheetIndex(a), j = wb.sheetIndex(b);
  if (i < 0 || j < 0) return { list: [-1], ext: 0, missing: i < 0 ? a : b };
  const lo = Math.min(i, j), hi = Math.max(i, j), list = [];
  for (let k = lo; k <= hi; k++) list.push(k);
  return { list, ext: 0 };
}

const nameCache = new WeakMap();

function lookupName(wb, name, spec, host) {
  const lc = name.toLowerCase();
  let scope = null;
  if (spec) { const s = resolveSheet(wb, spec, host); if (s.list[0] >= 0) scope = s.list[0]; }
  let found = null;
  for (const n of wb.names) if (n.name.toLowerCase() === lc && n.scope === (scope !== null ? scope : host)) { found = n; break; }
  if (!found) for (const n of wb.names) if (n.name.toLowerCase() === lc && n.scope === null) { found = n; break; }
  if (!found && scope === null) for (const n of wb.names) if (n.name.toLowerCase() === lc) { found = n; break; }
  return found;
}

function nameAst(n) {
  let c = nameCache.get(n);
  if (!c) {
    let ast;
    try { ast = parseFormula(n.text.replace(/^=/, ''), 1, 1); } catch (e) { ast = null; }
    c = { ast };
    nameCache.set(n, c);
  }
  return c.ast;
}

// ---- structured references --------------------------------------------------
function splitTop(s, sep) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") { cur += ch + (s[i + 1] || ''); i++; continue; }
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
const unbracket = (s) => { s = s.trim(); if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1); return s.replace(/'([\[\]#'@])/g, '$1'); };

function parseStructSpec(spec) {
  const items = [];
  for (const raw of splitTop(spec, ',')) {
    const part = raw.trim();
    if (part.includes(':') && splitTop(part, ':').length === 2) {
      const [a, b] = splitTop(part, ':');
      items.push({ cols: [unbracket(a), unbracket(b)] });
      continue;
    }
    let s = part;
    if (s.startsWith('@')) { items.push({ special: 'this' }); s = s.slice(1); if (!s) continue; }
    s = unbracket(s);
    if (/^#/.test(s)) {
      const sp = s.toLowerCase();
      items.push({ special: sp === '#this row' ? 'this' : sp === '#all' ? 'all' : sp === '#headers' ? 'headers' : sp === '#totals' ? 'totals' : 'data' });
    } else if (s) items.push({ cols: [s, s] });
  }
  return items;
}

function resolveStruct(wb, node, host) {
  let table = null;
  if (node.table) { const lc = node.table.toLowerCase(); table = wb.tables.find((t) => t.name.toLowerCase() === lc); }
  else table = wb.tables.find((t) => t.sheet === host) || null;
  if (!table) return [];
  const items = parseStructSpec(node.spec);
  const dataTop = table.r1 + table.headerRows, dataBot = table.r2 - table.totalsRows;
  let rows = null, cols = null, thisRow = false;
  const addRows = (a, b) => { rows = rows ? [Math.min(rows[0], a), Math.max(rows[1], b)] : [a, b]; };
  for (const it of items) {
    if (it.special === 'this') thisRow = true;
    else if (it.special === 'all') addRows(table.r1, table.r2);
    else if (it.special === 'headers') addRows(table.r1, table.r1 + Math.max(0, table.headerRows - 1));
    else if (it.special === 'totals') addRows(table.r2 - Math.max(0, table.totalsRows - 1), table.r2);
    else if (it.special === 'data') addRows(dataTop, dataBot);
    else if (it.cols) {
      const ci = (nm) => table.columns.findIndex((x) => x.toLowerCase() === nm.toLowerCase());
      const a = ci(it.cols[0]), b = ci(it.cols[1]);
      if (a >= 0 && b >= 0) { const lo = Math.min(a, b), hi = Math.max(a, b); cols = cols ? [Math.min(cols[0], lo), Math.max(cols[1], hi)] : [lo, hi]; }
    }
  }
  const c1 = table.c1 + (cols ? cols[0] : 0), c2 = cols ? table.c1 + cols[1] : table.c2;
  if (thisRow) return [tpl(table.sheet, { r: 0, rAbs: false, c: c1, cAbs: true }, { r: 0, rAbs: false, c: c2, cAbs: true }, c1 === c2 ? 'cell' : 'range', 'table:' + table.name)];
  const [ra, rb] = rows || [dataTop, dataBot];
  return [tpl(table.sheet, { r: ra, rAbs: true, c: c1, cAbs: true }, { r: rb, rAbs: true, c: c2, cAbs: true }, 'range', 'table:' + table.name)];
}

/** All reference templates for one AST (formulas, or the body of a defined name). */
function resolveRefs(wb, ast, host, depth = 0, flags = null) {
  const out = [];
  const mark = (list, n) => { if (flags) for (const t of list) { if (flags.blankOk.has(n)) t.blankOk = true; if (flags.numeric.has(n)) t.numeric = true; } };
  const push = (list, make) => { for (const sh of list.list) out.push(make(sh, list.ext, list.missing)); };
  walk(ast, (n) => {
    switch (n.t) {
      case 'ref': {
        const sl = resolveSheet(wb, n.sheet, host);
        const before = out.length;
        push(sl, (sh, ext, missing) => { const t = tpl(sh, n, n, 'cell', null, ext); if (missing) t.missing = missing; return t; });
        mark(out.slice(before), n);
        break;
      }
      case 'range': {
        const sl = resolveSheet(wb, n.sheet, host);
        let a = n.a, b = n.b;
        if (n.kind === 'col') { a = { r: 1, rAbs: true, c: n.a.c, cAbs: n.a.cAbs }; b = { r: MAX_ROW, rAbs: true, c: n.b.c, cAbs: n.b.cAbs }; }
        else if (n.kind === 'row') { a = { r: n.a.r, rAbs: n.a.rAbs, c: 1, cAbs: true }; b = { r: n.b.r, rAbs: n.b.rAbs, c: MAX_COL, cAbs: true }; }
        const before = out.length;
        push(sl, (sh, ext, missing) => { const t = tpl(sh, a, b, n.kind === 'cell' ? 'range' : n.kind, null, ext); if (missing) t.missing = missing; return t; });
        mark(out.slice(before), n);
        break;
      }
      case 'name': {
        if (depth > 4) break;
        const def = lookupName(wb, n.name, n.sheet, host);
        if (!def) break;
        const body = nameAst(def);
        if (!body) break;
        const startLen = out.length;
        for (const t of resolveRefs(wb, body, def.scope !== null ? def.scope : host, depth + 1)) {
          // names are written against absolute addresses (a relative one was parsed against A1): make it absolute
          const o = { ...t, via: 'name:' + def.name };
          if (!o.r1a) { o.r1 += 1; o.r1a = true; }
          if (!o.r2a) { o.r2 += 1; o.r2a = true; }
          if (!o.c1a) { o.c1 += 1; o.c1a = true; }
          if (!o.c2a) { o.c2 += 1; o.c2a = true; }
          out.push(o);
        }
        mark(out.slice(startLen), n);
        break;
      }
      case 'struct': {
        const before = out.length;
        for (const t of resolveStruct(wb, n, host)) out.push(t);
        mark(out.slice(before), n);
        break;
      }
      default: break;
    }
    return true;
  });
  return out;
}

/** Facts about a formula shape that do not depend on where it sits. */
function describeGroup(g) {
  if (g.info) return g.info;
  const info = { blankOk: new Set(), numeric: new Set(), literals: [], funcs: new Set(), volatile: [], depth: 0, nodes: 0, hasRefErr: false, externals: new Set(), topFn: null, pureConstant: true };
  if (g.bad) { g.info = info; return info; }
  const ast = g.ast;
  info.topFn = ast.t === 'fn' ? ast.name : null;
  const depthOf = (n, d) => {
    info.nodes++;
    let max = d;
    switch (n.t) {
      case 'fn': info.funcs.add(n.name); if (VOLATILE.has(n.name)) info.volatile.push(n.name); for (const a of n.args) max = Math.max(max, depthOf(a, d + 1)); break;
      case 'bin': case 'isect': case 'rangeop': max = Math.max(depthOf(n.l, d), depthOf(n.r, d)); break;
      case 'un': case 'at': case 'pct': max = depthOf(n.e, d); break;
      case 'paren': max = depthOf(n.e, d + 1); break;
      case 'union': for (const a of n.items) max = Math.max(max, depthOf(a, d)); break;
      case 'arr': for (const row of n.rows) for (const a of row) max = Math.max(max, depthOf(a, d + 1)); break;
      case 'ref': case 'range': case 'name': case 'struct': info.pureConstant = false; break;
      case 'err': if (n.v === '#REF!') info.hasRefErr = true; break;
      default: break;
    }
    if ((n.t === 'ref' || n.t === 'range' || n.t === 'name' || n.t === 'struct' || n.t === 'err') && n.sheet && n.sheet.ext !== undefined) info.externals.add(n.sheet.ext);
    return max;
  };
  info.depth = depthOf(ast, 1);
  // context flags for every reference-like node
  const isRef = (n) => n.t === 'ref' || n.t === 'range' || n.t === 'name' || n.t === 'struct';
  const ctxWalk = (n, chain) => {
    if (isRef(n)) {
      let i = chain.length - 1;
      while (i >= 0 && chain[i].t === 'paren') i--;
      const p = i >= 0 ? chain[i] : null;
      if (p) {
        if (p.t === 'fn' && BLANK_FNS.has(p.name)) info.blankOk.add(n);
        if (p.t === 'bin' && (p.op === '=' || p.op === '<>')) {
          const other = p.l === n ? p.r : p.l;
          if (other.t === 'str' && other.v === '') info.blankOk.add(n);
        }
        if (p.t === 'fn' && NUMERIC_FNS.has(p.name)) info.numeric.add(n);
        else if (p.t === 'bin' && '+-*/^'.includes(p.op)) info.numeric.add(n);
        else if (p.t === 'un' || p.t === 'pct') info.numeric.add(n);
      }
      return;
    }
    const next = chain.concat([n]);
    switch (n.t) {
      case 'fn': n.args.forEach((a) => ctxWalk(a, next)); break;
      case 'bin': case 'isect': case 'rangeop': ctxWalk(n.l, next); ctxWalk(n.r, next); break;
      case 'un': case 'at': case 'pct': case 'paren': ctxWalk(n.e, next); break;
      case 'union': n.items.forEach((a) => ctxWalk(a, next)); break;
      case 'arr': n.rows.forEach((row) => row.forEach((a) => ctxWalk(a, next))); break;
      default: break;
    }
  };
  ctxWalk(ast, []);
  walk(ast, (n, parent, idx) => {
    if (n.t !== 'num') return true;
    // sign: a unary minus directly above the number belongs to it
    const neg = parent && parent.t === 'un' && parent.op === '-';
    info.literals.push({ value: neg ? -n.v : n.v, raw: n.raw, parent: parent ? parent.t : null, op: parent && (parent.t === 'bin' || parent.t === 'un') ? parent.op : null, fn: parent && parent.t === 'fn' ? parent.name : null, argIdx: idx, node: n });
    return true;
  });
  g.info = info;
  return info;
}

/** Concrete rectangle a template reads when the formula sits at (r, c). */
function instantiate(t, r, c) {
  let a = t.r1a ? t.r1 : r + t.r1, b = t.r2a ? t.r2 : r + t.r2;
  let x = t.c1a ? t.c1 : c + t.c1, y = t.c2a ? t.c2 : c + t.c2;
  if (a > b) { const k = a; a = b; b = k; }
  if (x > y) { const k = x; x = y; y = k; }
  return [Math.max(1, a), Math.min(MAX_ROW, b), Math.max(1, x), Math.min(MAX_COL, y)];
}

/** Hull of everything a template reads while the formula runs over a block of cells. */
function bboxOver(t, R1, R2, C1, C2) {
  const rv = [t.r1a ? t.r1 : R1 + t.r1, t.r1a ? t.r1 : R2 + t.r1, t.r2a ? t.r2 : R1 + t.r2, t.r2a ? t.r2 : R2 + t.r2];
  const cv = [t.c1a ? t.c1 : C1 + t.c1, t.c1a ? t.c1 : C2 + t.c1, t.c2a ? t.c2 : C1 + t.c2, t.c2a ? t.c2 : C2 + t.c2];
  return [Math.max(1, Math.min(...rv)), Math.min(MAX_ROW, Math.max(...rv)), Math.max(1, Math.min(...cv)), Math.min(MAX_COL, Math.max(...cv))];
}

module.exports = { resolveRefs, describeGroup, instantiate, bboxOver, lookupName, nameAst, resolveSheet, VOLATILE };
