'use strict';
// Formula parser: text (without the leading "=") -> AST.
// References are stored relative to the cell the formula lives in (like R1C1), so two cells that hold
// "the same formula copied across" produce identical trees. Absolute parts ($) stay absolute.
//
// Node shapes:
//   num{v,raw} str{v} bool{v} err{v} empty{}
//   ref{sheet,r,rAbs,c,cAbs}                         one cell
//   range{sheet,a:{r,rAbs,c,cAbs},b:{...},kind}      kind: cell | col (A:A) | row (3:3)
//   name{name,sheet} struct{table,spec,sheet}
//   fn{name,raw,args} bin{op,l,r} un{op,e} pct{e} paren{e} arr{rows} at{e} rangeop{l,r} union{items} isect{l,r}
//   bad{text}
// sheet is null (same sheet) or {name, to?, ext?}  (to = 3D end sheet, ext = external workbook number)

const { MAX_ROW, MAX_COL, lettersToCol } = require('../addr');

class FormulaParseError extends Error {
  constructor(msg, pos) { super(msg); this.pos = pos; }
}

const RE = {
  num: /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y,
  err: /#(?:REF!|DIV\/0!|N\/A|NAME\?|NULL!|NUM!|VALUE!|SPILL!|CALC!|GETTING_DATA|FIELD!|BLOCKED!|CONNECT!|UNKNOWN!|PYTHON!)/y,
  word: /[A-Za-z_\\\u00A1-\uFFFF][A-Za-z0-9_.\\\u00A1-\uFFFF]*/y,
  cellRange: /(\$?)([A-Za-z]{1,3})(\$?)(\d+):(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_.(])/y,
  colRange: /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_.(!])/y,
  rowRange: /(\$?)(\d+):(\$?)(\d+)(?![A-Za-z0-9_.(])/y,
  cell: /(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_.(!\[])/y,
  threeD: /([A-Za-z_][A-Za-z0-9_.]*):([A-Za-z_][A-Za-z0-9_.]*)!/y,
  extBook: /\[(\d+)\]/y,
};

const BIN_PREC = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

function parseFormula(src, anchorR, anchorC) {
  let pos = 0;
  const n = src.length;
  const fail = (m) => { throw new FormulaParseError(m, pos); };

  const ws = () => { while (pos < n) { const c = src.charCodeAt(pos); if (c === 32 || c === 9 || c === 10 || c === 13) pos++; else break; } };
  const peek = () => src[pos];
  const rx = (re) => { re.lastIndex = pos; const m = re.exec(src); return m && m.index === pos ? m : null; };

  function colOk(letters) { const c = lettersToCol(letters); return c >= 1 && c <= MAX_COL ? c : 0; }
  function rowOk(s) { const r = parseInt(s, 10); return r >= 1 && r <= MAX_ROW ? r : 0; }

  const mkCell = (dCol, letters, dRow, digits) => {
    const c = colOk(letters), r = rowOk(digits);
    if (!c || !r) return null;
    return { r: dRow ? r : r - anchorR, rAbs: !!dRow, c: dCol ? c : c - anchorC, cAbs: !!dCol };
  };
  const mkCol = (d, letters) => { const c = colOk(letters); return c ? { r: null, rAbs: true, c: d ? c : c - anchorC, cAbs: !!d } : null; };
  const mkRow = (d, digits) => { const r = rowOk(digits); return r ? { r: d ? r : r - anchorR, rAbs: !!d, c: null, cAbs: true } : null; };

  // ---- expression levels -------------------------------------------------
  function parseExpr(minPrec) {
    let left = parseUnary();
    for (;;) {
      ws();
      let op = null;
      const ch = peek();
      if (ch === '<' || ch === '>') {
        const two = src.substr(pos, 2);
        op = two === '<=' || two === '>=' || two === '<>' ? two : ch;
      } else if (ch === '=' || ch === '&' || ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') op = ch;
      if (!op) break;
      const prec = BIN_PREC[op];
      if (prec < minPrec) break;
      pos += op.length;
      const right = parseExpr(prec + 1); // all binary operators are left-associative in Excel
      left = { t: 'bin', op, l: left, r: right };
    }
    return left;
  }

  function parseUnary() {
    ws();
    const ch = peek();
    if (ch === '-' || ch === '+') { pos++; return { t: 'un', op: ch, e: parseUnary() }; }
    if (ch === '@') { pos++; return { t: 'at', e: parseUnary() }; }
    let e = parsePrimaryChain();
    ws();
    while (peek() === '%') { pos++; e = { t: 'pct', e }; ws(); }
    return e;
  }

  // primary, then the reference operators ":" (range) and " " (intersection)
  function parsePrimaryChain() {
    let e = parsePrimary();
    for (;;) {
      const save = pos;
      ws();
      if (peek() === ':' && pos === save) { // A1:INDEX(...) style (plain A1:B2 is one token)
        pos++;
        const r = parsePrimary();
        e = { t: 'rangeop', l: e, r };
        continue;
      }
      if (pos > save && isRefLike(e) && startsOperand()) {
        const r = parsePrimary();
        e = { t: 'isect', l: e, r };
        continue;
      }
      pos = save;
      return e;
    }
  }

  const isRefLike = (e) => e.t === 'ref' || e.t === 'range' || e.t === 'name' || e.t === 'struct' || e.t === 'paren' || e.t === 'rangeop';
  function startsOperand() {
    const ch = peek();
    if (ch === undefined) return false;
    return /[A-Za-z_$'(\[\\]/.test(ch) && !/^(?:AND|OR)\b/.test(src.slice(pos, pos + 3));
  }

  function parsePrimary() {
    ws();
    const ch = peek();
    if (ch === undefined) fail('unexpected end of formula');
    if (ch === '"') return parseString();
    if (ch === '(') {
      pos++;
      const items = [parseExpr(1)];
      ws();
      while (peek() === ',') { pos++; items.push(parseExpr(1)); ws(); }
      if (peek() !== ')') fail('missing )');
      pos++;
      return items.length > 1 ? { t: 'paren', e: { t: 'union', items } } : { t: 'paren', e: items[0] };
    }
    if (ch === '{') return parseArray();
    if (ch === '#') {
      const m = rx(RE.err);
      if (!m) fail('bad error literal');
      pos += m[0].length;
      return { t: 'err', v: m[0] };
    }
    if (ch === "'") return parseQuotedSheetRef();
    if (ch === '[') return parseBracketStart();
    if (ch >= '0' && ch <= '9' || ch === '.' || ch === '$') {
      // row range 3:3 / $3:$5 first, then number, then $-cells
      let m = rx(RE.rowRange);
      if (m) {
        const a = mkRow(m[1], m[2]), b = mkRow(m[3], m[4]);
        if (a && b) { pos += m[0].length; return { t: 'range', sheet: null, a, b, kind: 'row' }; }
      }
      if (ch !== '$') {
        m = rx(RE.num);
        if (!m) fail('bad number');
        pos += m[0].length;
        return { t: 'num', v: parseFloat(m[0]), raw: m[0] };
      }
      return parseRefAfterSheet(null);
    }
    if (/[A-Za-z_\\\u00A1-\uFFFF]/.test(ch)) return parseWordStart();
    fail('unexpected "' + ch + '"');
  }

  function parseString() {
    pos++;
    let out = '';
    for (;;) {
      const e = src.indexOf('"', pos);
      if (e < 0) fail('unterminated string');
      out += src.slice(pos, e);
      if (src[e + 1] === '"') { out += '"'; pos = e + 2; } else { pos = e + 1; break; }
    }
    return { t: 'str', v: out };
  }

  function parseArray() {
    pos++;
    const rows = [[]];
    for (;;) {
      ws();
      const ch = peek();
      if (ch === '}') { pos++; break; }
      if (ch === ',') { pos++; continue; }
      if (ch === ';') { pos++; rows.push([]); continue; }
      const e = parseUnary();
      rows[rows.length - 1].push(e);
    }
    return { t: 'arr', rows };
  }

  // 'Sheet name'!A1  /  'Q1:Q4'!C10  /  '[1]Sheet1'!A1
  function parseQuotedSheetRef() {
    pos++;
    let name = '';
    for (;;) {
      const e = src.indexOf("'", pos);
      if (e < 0) fail('unterminated sheet name');
      name += src.slice(pos, e);
      if (src[e + 1] === "'") { name += "'"; pos = e + 2; } else { pos = e + 1; break; }
    }
    if (src[pos] !== '!') fail('expected ! after sheet name');
    pos++;
    return parseRefAfterSheet(sheetSpec(name));
  }

  function sheetSpec(name) {
    let ext;
    const m = /^\[(\d+)\](.*)$/.exec(name);
    if (m) { ext = parseInt(m[1], 10); name = m[2]; }
    const spec = { name };
    if (ext !== undefined) spec.ext = ext;
    return spec;
  }

  // [1]Sheet1!A1 (external workbook)  or  [@Col] / [Col] (table column without table name)
  function parseBracketStart() {
    const m = rx(RE.extBook);
    if (m) {
      pos += m[0].length;
      const wm = /^(?:'((?:[^']|'')*)'|([A-Za-z0-9_.\u00A1-\uFFFF ]+?))!/.exec(src.slice(pos));
      if (!wm) fail('bad external reference');
      pos += wm[0].length;
      const nm = wm[1] !== undefined ? wm[1].replace(/''/g, "'") : wm[2];
      return parseRefAfterSheet({ name: nm, ext: parseInt(m[1], 10) });
    }
    return parseStruct(null, null);
  }

  // balanced [...] after an optional table name
  function parseStruct(table, sheet) {
    const start = pos;
    let depth = 0;
    for (; pos < n; pos++) {
      const c = src[pos];
      if (c === "'") { pos++; continue; } // escape inside column names: '[ '] '# ''
      if (c === '[') depth++;
      else if (c === ']') { depth--; if (depth === 0) { pos++; break; } }
    }
    if (depth !== 0) fail('unterminated [');
    return { t: 'struct', table, spec: src.slice(start + 1, pos - 1), sheet };
  }

  function parseWordStart() {
    // 3D reference with unquoted names: Sheet1:Sheet3!A1, Q1:Q4!C10
    let m = rx(RE.threeD);
    if (m) {
      pos += m[0].length;
      return parseRefAfterSheet({ name: m[1], to: m[2] });
    }
    // cell-like things first: A1, A1:B2, A:A  (but not LOG10( or Sheet1!)
    const refNode = tryPlainRef(null);
    if (refNode) return refNode;
    m = rx(RE.word);
    if (!m) fail('unexpected character');
    const word = m[0];
    const after = src[pos + word.length];
    if (after === '(') {
      pos += word.length + 1;
      return parseCall(word);
    }
    if (after === '!') {
      pos += word.length + 1;
      return parseRefAfterSheet({ name: word });
    }
    if (after === '[') {
      pos += word.length;
      return parseStruct(word, null);
    }
    pos += word.length;
    const up = word.toUpperCase();
    if (up === 'TRUE' || up === 'FALSE') return { t: 'bool', v: up === 'TRUE' };
    return { t: 'name', name: word, sheet: null };
  }

  function tryPlainRef(sheet) {
    let m = rx(RE.cellRange);
    if (m) {
      const a = mkCell(m[1], m[2], m[3], m[4]), b = mkCell(m[5], m[6], m[7], m[8]);
      if (a && b) { pos += m[0].length; return { t: 'range', sheet, a, b, kind: 'cell' }; }
    }
    m = rx(RE.colRange);
    if (m) {
      const a = mkCol(m[1], m[2]), b = mkCol(m[3], m[4]);
      if (a && b) { pos += m[0].length; return { t: 'range', sheet, a, b, kind: 'col' }; }
    }
    m = rx(RE.rowRange);
    if (m) {
      const a = mkRow(m[1], m[2]), b = mkRow(m[3], m[4]);
      if (a && b) { pos += m[0].length; return { t: 'range', sheet, a, b, kind: 'row' }; }
    }
    m = rx(RE.cell);
    if (m) {
      const a = mkCell(m[1], m[2], m[3], m[4]);
      if (a) { pos += m[0].length; return { t: 'ref', sheet, ...a }; }
    }
    return null;
  }

  // after "Sheet!" has been consumed
  function parseRefAfterSheet(sheet) {
    const r = tryPlainRef(sheet);
    if (r) return r;
    if (peek() === '#') {
      const m = rx(RE.err);
      if (m) { pos += m[0].length; return { t: 'err', v: m[0], sheet }; }
    }
    const m = rx(RE.word);
    if (m) {
      const word = m[0];
      if (src[pos + word.length] === '[') { pos += word.length; return parseStruct(word, sheet); }
      pos += word.length;
      return { t: 'name', name: word, sheet };
    }
    fail('bad reference after sheet name');
  }

  function parseCall(raw) {
    const args = [];
    ws();
    if (peek() === ')') { pos++; return mkFn(raw, args); }
    for (;;) {
      ws();
      if (peek() === ',' || peek() === ')') args.push({ t: 'empty' });
      else args.push(parseExpr(1));
      ws();
      if (peek() === ',') { pos++; continue; }
      if (peek() === ')') { pos++; break; }
      fail('expected , or ) in function call');
    }
    return mkFn(raw, args);
  }

  const root = parseExpr(1);
  ws();
  if (pos < n) fail('unexpected "' + src[pos] + '"');
  return root;
}

// _xlfn.XLOOKUP -> XLOOKUP ; _xlfn._xlws.SORT -> SORT
function mkFn(raw, args) {
  const name = raw.replace(/^(?:_xl(?:fn|ws|pm|udf)\.)+/i, '').toUpperCase();
  return { t: 'fn', name, raw, args };
}

module.exports = { parseFormula, FormulaParseError };
