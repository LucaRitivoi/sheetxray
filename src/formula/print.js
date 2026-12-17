'use strict';
// Turn a formula AST back into text: A1 style (for people) or R1C1 style (a canonical key used to
// decide whether two cells hold "the same formula").

const { colToLetters } = require('../addr');

function sheetPrefix(sh) {
  if (!sh) return '';
  const q = (nm) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(nm) && !/^[A-Za-z]{1,3}\d+$/.test(nm) && !/^R\d*C\d*$/i.test(nm) ? nm : `'${nm.replace(/'/g, "''")}'`);
  let t;
  if (sh.ext !== undefined) {
    const raw = `[${sh.ext}]${sh.name}`;
    t = q(sh.name) === sh.name ? raw : `'${raw.replace(/'/g, "''")}'`;
  } else if (sh.to) {
    t = (q(sh.name) === sh.name && q(sh.to) === sh.to) ? `${sh.name}:${sh.to}` : `'${sh.name.replace(/'/g, "''")}:${sh.to.replace(/'/g, "''")}'`;
  } else t = q(sh.name);
  return t + '!';
}

function a1Cell(p, ar, ac) {
  const row = p.r === null ? '' : (p.rAbs ? '$' : '') + (p.rAbs ? p.r : ar + p.r);
  const col = p.c === null ? '' : (p.cAbs ? '$' : '') + colToLetters(p.cAbs ? p.c : ac + p.c);
  return col + row;
}

function r1c1Part(letter, abs, v) {
  if (v === null) return '';
  if (abs) return letter + v;
  return v === 0 ? letter : `${letter}[${v}]`;
}
const r1c1Cell = (p) => r1c1Part('R', p.rAbs, p.r) + r1c1Part('C', p.cAbs, p.c);

function printAst(node, opts) {
  const a1 = opts.mode !== 'r1c1';
  const ar = opts.ar || 0, ac = opts.ac || 0;
  const hook = opts.ref;
  const cell = (p) => (a1 ? a1Cell(p, ar, ac) : r1c1Cell(p));
  const go = (n) => {
    switch (n.t) {
      case 'num': return n.raw;
      case 'str': return '"' + n.v.replace(/"/g, '""') + '"';
      case 'bool': return n.v ? 'TRUE' : 'FALSE';
      case 'err': return sheetPrefix(n.sheet) + n.v;
      case 'empty': return '';
      case 'ref': {
        const text = sheetPrefix(n.sheet) + cell(n);
        return hook ? hook(n, text) : text;
      }
      case 'range': {
        const text = sheetPrefix(n.sheet) + cell(n.a) + ':' + cell(n.b);
        return hook ? hook(n, text) : text;
      }
      case 'name': {
        const text = sheetPrefix(n.sheet) + n.name;
        return hook ? hook(n, text) : text;
      }
      case 'struct': {
        const text = sheetPrefix(n.sheet) + (n.table || '') + '[' + n.spec + ']';
        return hook ? hook(n, text) : text;
      }
      case 'fn': return (opts.rawFn ? n.raw : n.name) + '(' + n.args.map(go).join(',') + ')';
      case 'bin': return go(n.l) + n.op + go(n.r);
      case 'un': return n.op + go(n.e);
      case 'at': return '@' + go(n.e);
      case 'pct': return go(n.e) + '%';
      case 'paren': return '(' + go(n.e) + ')';
      case 'union': return n.items.map(go).join(',');
      case 'isect': return go(n.l) + ' ' + go(n.r);
      case 'rangeop': return go(n.l) + ':' + go(n.r);
      case 'arr': return '{' + n.rows.map((r) => r.map(go).join(',')).join(';') + '}';
      case 'bad': return n.text;
      default: return '?';
    }
  };
  return go(node);
}

const toA1 = (ast, ar, ac, extra) => printAst(ast, { mode: 'a1', ar, ac, ...extra });
const toKey = (ast) => printAst(ast, { mode: 'r1c1' });

// visit every node (depth-first, parents before children)
function walk(node, fn, parent, idx) {
  if (!node) return;
  if (fn(node, parent, idx) === false) return;
  switch (node.t) {
    case 'fn': node.args.forEach((a, i) => walk(a, fn, node, i)); break;
    case 'bin': walk(node.l, fn, node, 0); walk(node.r, fn, node, 1); break;
    case 'isect': case 'rangeop': walk(node.l, fn, node, 0); walk(node.r, fn, node, 1); break;
    case 'un': case 'at': case 'pct': case 'paren': walk(node.e, fn, node, 0); break;
    case 'union': node.items.forEach((a, i) => walk(a, fn, node, i)); break;
    case 'arr': node.rows.forEach((row) => row.forEach((a) => walk(a, fn, node, 0))); break;
    default: break;
  }
}

module.exports = { printAst, toA1, toKey, walk, sheetPrefix, a1Cell };
