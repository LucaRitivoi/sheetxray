'use strict';
// Two readable views of a formula, both deterministic (no AI):
//  - pretty(): the formula indented like code, with references shown by their labels
//  - english(): one plain sentence, composed from the formula tree using a template per function
// Labels are wrapped in **double stars**, addresses and function names in `backticks`; the HUD turns those
// markers into styling after escaping, so cell text can never inject HTML.

const { printAst } = require('./formula/print');
const { resolveSheet, resolveRefs, instantiate } = require('./analyze');
const { rangeText } = require('./addr');

function makeExplainer(model, labeler) {
  const wb = model.wb;

  // ---- how one reference node is shown -----------------------------------------
  // where clicking a reference should jump to: the first cell it points at
  function targetOf(node, ctx) {
    try {
      const t = resolveRefs(wb, node, ctx.host).find((x) => x.sh >= 0);
      if (!t) return null;
      const [r1, r2, c1, c2] = instantiate(t, ctx.r, ctx.c);
      return { sheet: t.sh, r1, r2, c1, c2 };
    } catch (e) { return null; }
  }

  function refInfo(node, ctx) {
    const info = refInfo0(node, ctx);
    info.target = targetOf(node, ctx);
    return info;
  }

  function refInfo0(node, ctx) {
    const addr = printAst(node, { mode: 'a1', ar: ctx.r, ac: ctx.c });
    if (node.t === 'name') return { label: node.name, addr, isName: true };
    if (node.t === 'struct') {
      const col = /\[([^\[\]#@]+)\]|^@?([^\[\]#,]+)$/.exec(node.spec);
      const name = col ? (col[1] || col[2]) : null;
      return { label: name ? name.replace(/'(.)/g, '$1') : node.table, addr };
    }
    if (node.t !== 'ref' && node.t !== 'range') return { label: null, addr };
    const sl = resolveSheet(wb, node.sheet, ctx.host);
    if (sl.list.length !== 1 || sl.list[0] < 0) return { label: null, addr };
    const si = sl.list[0];
    const abs = (p) => [p.rAbs ? p.r : ctx.r + p.r, p.cAbs ? p.c : ctx.c + p.c];
    let label;
    if (node.t === 'ref') { const [r, c] = abs(node); label = labeler.cell(si, r, c); }
    else if (node.kind === 'cell') {
      const [r1, c1] = abs(node.a), [r2, c2] = abs(node.b);
      label = labeler.rect(si, Math.min(r1, r2), Math.max(r1, r2), Math.min(c1, c2), Math.max(c1, c2));
    }
    if (label && si !== ctx.host) label += ` (${wb.sheets[si].name})`;
    return { label: label || null, addr, range: node.t === 'range' };
  }

  // ---- tokens + layout (pretty printer) -------------------------------------------
  const P = (t) => ({ k: 'p', t });
  const OPS = { '+': ' + ', '-': ' − ', '*': ' × ', '/': ' ÷ ', '^': '^', '&': ' & ', '=': ' = ', '<>': ' ≠ ', '<': ' < ', '>': ' > ', '<=': ' ≤ ', '>=': ' ≥ ' };

  function toks(n, ctx) {
    switch (n.t) {
      case 'num': return [{ k: 'num', t: n.raw }];
      case 'str': return [{ k: 'str', t: '"' + n.v + '"' }];
      case 'bool': return [{ k: 'num', t: n.v ? 'TRUE' : 'FALSE' }];
      case 'err': return [{ k: 'err', t: n.v }];
      case 'empty': return [];
      case 'ref': case 'range': case 'name': case 'struct': {
        const info = refInfo(n, ctx);
        return [{ k: info.isName ? 'name' : 'ref', t: info.label || info.addr, addr: info.addr, label: info.label || undefined, to: info.target || undefined }];
      }
      case 'fn': {
        const out = [{ k: 'fn', t: n.name }, P('(')];
        n.args.forEach((a, i) => { if (i) out.push(P(', ')); out.push(...toks(a, ctx)); });
        out.push(P(')'));
        return out;
      }
      case 'bin': return [...toks(n.l, ctx), { k: 'op', t: OPS[n.op] || n.op }, ...toks(n.r, ctx)];
      case 'un': return [{ k: 'op', t: n.op }, ...toks(n.e, ctx)];
      case 'at': return [{ k: 'op', t: '@' }, ...toks(n.e, ctx)];
      case 'pct': return [...toks(n.e, ctx), { k: 'op', t: '%' }];
      case 'paren': return [P('('), ...toks(n.e, ctx), P(')')];
      case 'union': { const o = []; n.items.forEach((a, i) => { if (i) o.push(P(', ')); o.push(...toks(a, ctx)); }); return o; }
      case 'isect': return [...toks(n.l, ctx), P(' '), ...toks(n.r, ctx)];
      case 'rangeop': return [...toks(n.l, ctx), P(':'), ...toks(n.r, ctx)];
      case 'arr': return [P('{'), ...n.rows.flatMap((row, i) => [...(i ? [P('; ')] : []), ...row.flatMap((a, j) => [...(j ? [P(', ')] : []), ...toks(a, ctx)])]), P('}')];
      default: return [{ k: 'p', t: n.text || '?' }];
    }
  }
  const flatLen = (ts) => ts.reduce((s, t) => s + t.t.length, 0);

  function lay(n, ind, ctx) {
    const flat = toks(n, ctx);
    if (flatLen(flat) <= 64 || !['fn', 'bin', 'paren'].includes(n.t)) return [{ ind, toks: flat }];
    if (n.t === 'fn') {
      const lines = [{ ind, toks: [{ k: 'fn', t: n.name }, P('(')] }];
      n.args.forEach((a, i) => {
        const sub = lay(a, ind + 1, ctx);
        if (i < n.args.length - 1) sub[sub.length - 1].toks.push(P(','));
        lines.push(...sub);
      });
      lines.push({ ind, toks: [P(')')] });
      return lines;
    }
    if (n.t === 'paren') return [{ ind, toks: [P('(')] }, ...lay(n.e, ind + 1, ctx), { ind, toks: [P(')')] }];
    const L = lay(n.l, ind, ctx), R = lay(n.r, ind, ctx);
    R[0].toks.unshift({ k: 'op', t: (OPS[n.op] || n.op).trim() + ' ' });
    return [...L, ...R];
  }

  // ---- English -----------------------------------------------------------------------
  const bold = (s) => `**${s}**`;
  const code = (s) => '`' + s + '`';
  const list = (a) => (a.length <= 1 ? a.join('') : a.length === 2 ? `${a[0]} and ${a[1]}` : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const isNum = (n, v) => n && n.t === 'num' && (v === undefined || n.v === v);

  function phrase(n, ctx) {
    switch (n.t) {
      case 'num': return n.raw;
      case 'str': return n.v === '' ? 'blank text' : `"${n.v}"`;
      case 'bool': return n.v ? 'TRUE' : 'FALSE';
      case 'err': return code(n.v);
      case 'empty': return 'nothing';
      case 'ref': case 'range': case 'name': case 'struct': {
        const i = refInfo(n, ctx);
        if (i.label) return i.range ? `${bold(i.label)} (${code(i.addr)})` : bold(i.label);
        return code(i.addr);
      }
      case 'paren': return `(${phrase(n.e, ctx)})`;
      case 'un': return n.op === '-' ? `−${phrase(n.e, ctx)}` : phrase(n.e, ctx);
      case 'at': return phrase(n.e, ctx);
      case 'pct': return isNum(n.e) ? `${n.e.raw}%` : `${phrase(n.e, ctx)}%`;
      case 'bin': return binPhrase(n, ctx);
      case 'fn': return fnPhrase(n, ctx);
      case 'arr': return '{' + n.rows.map((r) => r.map((a) => phrase(a, ctx)).join(', ')).join('; ') + '}';
      case 'union': return list(n.items.map((a) => phrase(a, ctx)));
      case 'isect': return `where ${phrase(n.l, ctx)} crosses ${phrase(n.r, ctx)}`;
      case 'rangeop': return `${phrase(n.l, ctx)} through ${phrase(n.r, ctx)}`;
      default: return 'something this tool could not read';
    }
  }
  function binPhrase(n, ctx) {
    const l = phrase(n.l, ctx), r = phrase(n.r, ctx);
    switch (n.op) {
      case '+': return `${l} + ${r}`;
      case '-': return `${l} − ${r}`;
      case '*': return `${l} × ${r}`;
      case '/': return `${l} ÷ ${r}`;
      case '^': return isNum(n.r, 2) ? `${l} squared` : isNum(n.r, 0.5) ? `the square root of ${l}` : `${l} to the power of ${r}`;
      case '&': return `${l} joined with ${r}`;
      case '=': return `${l} equals ${r}`;
      case '<>': return `${l} is not equal to ${r}`;
      case '>': return `${l} is more than ${r}`;
      case '<': return `${l} is less than ${r}`;
      case '>=': return `${l} is at least ${r}`;
      case '<=': return `${l} is at most ${r}`;
      default: return `${l} ${n.op} ${r}`;
    }
  }

  // each template gets the argument phrases (a), the argument nodes (n) and the context
  const T = {
    SUM: (a) => `the total of ${list(a)}`,
    AVERAGE: (a) => `the average of ${list(a)}`,
    MIN: (a) => `the smallest of ${list(a)}`,
    MAX: (a) => `the largest of ${list(a)}`,
    COUNT: (a) => `how many numbers are in ${list(a)}`,
    COUNTA: (a) => `how many non-empty cells are in ${list(a)}`,
    COUNTBLANK: (a) => `how many blank cells are in ${list(a)}`,
    MEDIAN: (a) => `the median of ${list(a)}`,
    PRODUCT: (a) => `${list(a)} multiplied together`,
    IF: (a, n) => `if ${a[0]}, ${a[1] ?? 'TRUE'}, otherwise ${n[2] ? a[2] : 'FALSE'}`,
    IFS: (a) => { const o = []; for (let i = 0; i + 1 < a.length; i += 2) o.push(`${i ? 'else if' : 'if'} ${a[i]} then ${a[i + 1]}`); return o.join(', '); },
    IFERROR: (a) => `${a[0]}, or ${a[1]} if that is an error`,
    IFNA: (a) => `${a[0]}, or ${a[1]} if that is #N/A`,
    AND: (a) => `all of these are true: ${list(a)}`,
    OR: (a) => `at least one of these is true: ${list(a)}`,
    NOT: (a) => `not (${a[0]})`,
    XOR: (a) => `exactly one of ${list(a)} is true`,
    TRUE: () => 'TRUE', FALSE: () => 'FALSE',
    ROUND: (a, n) => (isNum(n[1], 0) ? `${a[0]} rounded to a whole number` : `${a[0]} rounded to ${a[1]} decimal places`),
    ROUNDUP: (a) => `${a[0]} rounded up to ${a[1]} decimal places`,
    ROUNDDOWN: (a) => `${a[0]} rounded down to ${a[1]} decimal places`,
    CEILING: (a) => `${a[0]} rounded up to a multiple of ${a[1]}`,
    FLOOR: (a) => `${a[0]} rounded down to a multiple of ${a[1]}`,
    TRUNC: (a) => `${a[0]} with the decimals cut off`,
    INT: (a) => `the whole-number part of ${a[0]}`,
    ABS: (a) => `the absolute value of ${a[0]}`,
    SQRT: (a) => `the square root of ${a[0]}`,
    POWER: (a) => `${a[0]} to the power of ${a[1]}`,
    MOD: (a) => `the remainder of ${a[0]} ÷ ${a[1]}`,
    EXP: (a) => `e to the power of ${a[0]}`,
    LN: (a) => `the natural log of ${a[0]}`,
    LOG: (a) => `the log of ${a[0]}${a[1] ? ` in base ${a[1]}` : ''}`,
    SIGN: (a) => `the sign (positive, zero or negative) of ${a[0]}`,
    RAND: () => 'a random number between 0 and 1 (changes on every recalculation)',
    RANDBETWEEN: (a) => `a random whole number from ${a[0]} to ${a[1]} (changes on every recalculation)`,
    VLOOKUP: (a, n) => `looks up ${a[0]} in the first column of ${a[1]} and returns the value from column ${a[2]}${n[3] && (isNum(n[3], 0) || (n[3].t === 'bool' && !n[3].v)) ? ' (exact match)' : ' (closest match)'}`,
    HLOOKUP: (a, n) => `looks up ${a[0]} in the first row of ${a[1]} and returns the value from row ${a[2]}${n[3] && (isNum(n[3], 0) || (n[3].t === 'bool' && !n[3].v)) ? ' (exact match)' : ' (closest match)'}`,
    XLOOKUP: (a, n) => `looks up ${a[0]} in ${a[1]} and returns the matching value from ${a[2]}${n[3] && n[3].t !== 'empty' ? `, or ${a[3]} if there is no match` : ''}`,
    LOOKUP: (a) => `looks up ${a[0]} in ${a[1]}${a[2] ? ` and returns the matching value from ${a[2]}` : ''}`,
    MATCH: (a, n) => `the position of ${a[0]} within ${a[1]}${n[2] && isNum(n[2], 0) ? ' (exact match)' : ''}`,
    XMATCH: (a) => `the position of ${a[0]} within ${a[1]}`,
    INDEX: (a) => (a.length >= 3 ? `the value in ${a[0]} at row ${a[1]}, column ${a[2]}` : `the value in ${a[0]} at position ${a[1]}`),
    CHOOSE: (a) => `picks item number ${a[0]} from ${list(a.slice(1))}`,
    SWITCH: (a) => `compares ${a[0]} against ${list(a.slice(1))}`,
    SUMIF: (a, n) => (n[2] ? `the total of ${a[2]} where ${a[0]} matches ${a[1]}` : `the total of ${a[0]} that match ${a[1]}`),
    SUMIFS: (a) => { const c = []; for (let i = 1; i + 1 < a.length; i += 2) c.push(`${a[i]} matches ${a[i + 1]}`); return `the total of ${a[0]} where ${list(c)}`; },
    COUNTIF: (a) => `how many of ${a[0]} match ${a[1]}`,
    COUNTIFS: (a) => { const c = []; for (let i = 0; i + 1 < a.length; i += 2) c.push(`${a[i]} matches ${a[i + 1]}`); return `how many rows have ${list(c)}`; },
    AVERAGEIF: (a, n) => `the average of ${n[2] ? a[2] : a[0]} where ${a[0]} matches ${a[1]}`,
    AVERAGEIFS: (a) => { const c = []; for (let i = 1; i + 1 < a.length; i += 2) c.push(`${a[i]} matches ${a[i + 1]}`); return `the average of ${a[0]} where ${list(c)}`; },
    MAXIFS: (a) => { const c = []; for (let i = 1; i + 1 < a.length; i += 2) c.push(`${a[i]} matches ${a[i + 1]}`); return `the largest of ${a[0]} where ${list(c)}`; },
    MINIFS: (a) => { const c = []; for (let i = 1; i + 1 < a.length; i += 2) c.push(`${a[i]} matches ${a[i + 1]}`); return `the smallest of ${a[0]} where ${list(c)}`; },
    SUMPRODUCT: (a) => `multiplies ${list(a)} together row by row and adds up the results`,
    SUBTOTAL: (a) => `a subtotal of ${list(a.slice(1))} (ignores other subtotals)`,
    AGGREGATE: (a) => `an aggregate of ${list(a.slice(2))}`,
    LARGE: (a) => `the ${a[1]}th largest of ${a[0]}`,
    SMALL: (a) => `the ${a[1]}th smallest of ${a[0]}`,
    RANK: (a) => `the rank of ${a[0]} among ${a[1]}`,
    STDEV: (a) => `the standard deviation of ${list(a)}`,
    VAR: (a) => `the variance of ${list(a)}`,
    PERCENTILE: (a) => `the ${a[1]} percentile of ${a[0]}`,
    CORREL: (a) => `how strongly ${a[0]} and ${a[1]} move together`,
    FORECAST: (a) => `a straight-line prediction for ${a[0]}`,
    CONCAT: (a) => `${list(a)} joined together`,
    CONCATENATE: (a) => `${list(a)} joined together`,
    TEXTJOIN: (a) => `${list(a.slice(2))} joined together with ${a[0]} between them`,
    LEFT: (a) => `the first ${a[1] ?? '1'} characters of ${a[0]}`,
    RIGHT: (a) => `the last ${a[1] ?? '1'} characters of ${a[0]}`,
    MID: (a) => `${a[2]} characters of ${a[0]} starting at position ${a[1]}`,
    LEN: (a) => `the number of characters in ${a[0]}`,
    TRIM: (a) => `${a[0]} without extra spaces`,
    UPPER: (a) => `${a[0]} in capital letters`,
    LOWER: (a) => `${a[0]} in lower case`,
    PROPER: (a) => `${a[0]} with each word capitalised`,
    TEXT: (a) => `${a[0]} formatted as text using ${a[1]}`,
    VALUE: (a) => `${a[0]} converted to a number`,
    SUBSTITUTE: (a) => `${a[0]} with ${a[1]} replaced by ${a[2]}`,
    FIND: (a) => `the position of ${a[0]} inside ${a[1]}`,
    SEARCH: (a) => `the position of ${a[0]} inside ${a[1]}`,
    DATE: (a) => `the date ${a[0]}-${a[1]}-${a[2]}`,
    YEAR: (a) => `the year of ${a[0]}`,
    MONTH: (a) => `the month of ${a[0]}`,
    DAY: (a) => `the day of ${a[0]}`,
    TODAY: () => "today's date (changes every day)",
    NOW: () => 'the current date and time (changes constantly)',
    EDATE: (a) => `the date ${a[1]} months after ${a[0]}`,
    EOMONTH: (a) => `the last day of the month, ${a[1]} months after ${a[0]}`,
    DATEDIF: (a) => `the time between ${a[0]} and ${a[1]} in ${a[2]}`,
    WEEKDAY: (a) => `the day of the week of ${a[0]}`,
    NETWORKDAYS: (a) => `the number of working days from ${a[0]} to ${a[1]}`,
    PMT: (a) => `the regular payment for a loan with rate ${a[0]}, ${a[1]} payments and amount ${a[2]}`,
    IPMT: (a) => `the interest part of payment ${a[1]}`,
    PPMT: (a) => `the principal part of payment ${a[1]}`,
    FV: (a) => `the future value with rate ${a[0]} over ${a[1]} periods`,
    PV: (a) => `the present value with rate ${a[0]} over ${a[1]} periods`,
    NPV: (a) => `the net present value of ${list(a.slice(1))} at rate ${a[0]}`,
    IRR: (a) => `the internal rate of return of ${a[0]}`,
    RATE: (a) => `the interest rate per period`,
    NPER: (a) => `how many periods it takes (rate ${a[0]})`,
    ISBLANK: (a) => `${a[0]} is empty`,
    ISNUMBER: (a) => `${a[0]} is a number`,
    ISTEXT: (a) => `${a[0]} is text`,
    ISERROR: (a) => `${a[0]} is an error`,
    ISNA: (a) => `${a[0]} is #N/A`,
    ROW: (a) => (a.length ? `the row number of ${a[0]}` : 'the row number of this cell'),
    COLUMN: (a) => (a.length ? `the column number of ${a[0]}` : 'the column number of this cell'),
    ROWS: (a) => `how many rows are in ${a[0]}`,
    COLUMNS: (a) => `how many columns are in ${a[0]}`,
    OFFSET: (a) => `the cell found by moving ${a[1]} rows and ${a[2]} columns from ${a[0]} (volatile: recalculates all the time)`,
    INDIRECT: (a) => `the cell whose address is written in the text ${a[0]} (volatile, and hides what it reads)`,
    N: (a) => `${a[0]} as a number`,
    UNIQUE: (a) => `the unique values of ${a[0]}`,
    SORT: (a) => `${a[0]} sorted`,
    FILTER: (a) => `the rows of ${a[0]} where ${a[1]}`,
    TRANSPOSE: (a) => `${a[0]} flipped rows ↔ columns`,
    SEQUENCE: (a) => `a series of ${a[0]} numbers`,
  };

  function fnPhrase(n, ctx) {
    const a = n.args.map((x) => phrase(x, ctx));
    const t = T[n.name];
    if (t) { try { return t(a, n.args, ctx); } catch (e) { /* fall through to the generic wording */ } }
    return `uses ${code(n.name)}(${a.join(', ')})`;
  }

  function sentence(ast, ctx) {
    let s = phrase(ast, ctx).trim();
    if (!s) return '';
    const m = /^([a-z])/.exec(s);
    if (m) s = s[0].toUpperCase() + s.slice(1);
    if (!/[.!?]$/.test(s)) s += '.';
    return s;
  }

  function describe(sheetIdx, r, c) {
    const cell = wb.sheets[sheetIdx].get(r, c);
    if (!cell || cell.g < 0) return null;
    const b = cell.b >= 0 ? model.blocks[cell.b] : null;
    const [ar, ac] = b && b.kind === 'array' ? [b.r1, b.c1] : [r, c];
    const g = wb.groups[cell.g];
    const ctx = { host: sheetIdx, r: ar, c: ac };
    if (g.bad) return { a1: '=' + g.key.replace(/^BAD:/, ''), lines: [], english: 'This formula could not be read by sheetxray.', functions: [], unreadable: true };
    const a1 = '=' + printAst(g.ast, { mode: 'a1', ar, ac, rawFn: false });
    return {
      a1,
      lines: lay(g.ast, 0, ctx),
      english: sentence(g.ast, ctx),
      functions: [...(g.info ? g.info.funcs : [])],
      array: !!cell.arr,
    };
  }

  return { describe, phrase, sentence, refInfo, lay, rangeText };
}

module.exports = { makeExplainer };
