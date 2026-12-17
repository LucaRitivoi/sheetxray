'use strict';
// Reads an .xlsx (as a Buffer) into a workbook model: sheets, cells with cached values, formulas
// grouped by their R1C1 shape (shared formulas expand for free), defined names, tables, external links,
// and hidden sheet/row/column state. Read-only: nothing here ever writes anything.

const { readZip } = require('./zip');
const { parseXml, decodeOoxmlEscapes } = require('./xml');
const { parseFormula } = require('./formula/parse');
const { toKey } = require('./formula/print');
const { parseCell, parseRange, cellKey } = require('./addr');

class Cell {
  constructor(r, c, k, v, g, s) {
    this.r = r; this.c = c;
    this.k = k; // 'n' number, 't' text, 'b' boolean, 'e' error, 'z' no value
    this.v = v;
    this.g = g; // formula group index, or -1 for a constant
    this.s = s; // style (xf) index
    this.b = -1; // block index (filled in by the graph step)
    this.arr = null; // {r2,c2}: this is the master of an array formula covering r..r2, c..c2
    this.ghost = false; // inside an array formula's range, but not its master
  }
}

class Sheet {
  constructor(name, index, state) {
    this.name = name; this.index = index; this.state = state || 'visible';
    this.cells = new Map();
    this.hiddenRows = new Set();
    this.hiddenCols = []; // [c1, c2]
    this.tables = [];
    this.minR = Infinity; this.minC = Infinity; this.maxR = 0; this.maxC = 0;
  }
  get(r, c) { return this.cells.get(cellKey(r, c)); }
  isColHidden(c) { return this.hiddenCols.some(([a, b]) => c >= a && c <= b); }
}

class WorkbookError extends Error {}

const REL_BASE = 'xl/';
function resolveTarget(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = (base + target).split('/');
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.' && p !== '') out.push(p); }
  return out.join('/');
}

function parseRels(xml, baseDir) {
  const rels = new Map();
  if (!xml) return rels;
  parseXml(xml, {
    open(n, a) {
      if (n === 'Relationship' && a.Id) rels.set(a.Id, { type: a.Type || '', target: a.Target || '', external: a.TargetMode === 'External', path: a.TargetMode === 'External' ? a.Target : resolveTarget(baseDir, a.Target || '') });
    },
  });
  return rels;
}

function parseSharedStrings(xml) {
  const out = [];
  if (!xml) return out;
  let inSi = false, inT = false, inRPh = 0, cur = '';
  parseXml(xml, {
    open(n) {
      if (n === 'si') { inSi = true; cur = ''; } else if (n === 'rPh') inRPh++; else if (n === 't' && inSi && !inRPh) inT = true;
    },
    close(n) {
      if (n === 'si') { out.push(decodeOoxmlEscapes(cur)); inSi = false; } else if (n === 'rPh') inRPh--; else if (n === 't') inT = false;
    },
    text(t) { if (inT) cur += t; },
  });
  return out;
}

// Which style indexes are dates or percentages (that is all we need styles for)
function parseStyles(xml) {
  const kinds = [];
  if (!xml) return kinds;
  const custom = new Map();
  let inXfs = false;
  parseXml(xml, {
    open(n, a) {
      if (n === 'numFmt') custom.set(+a.numFmtId, a.formatCode || '');
      else if (n === 'cellXfs') inXfs = true;
      else if (n === 'xf' && inXfs) kinds.push(+a.numFmtId || 0);
    },
    close(n) { if (n === 'cellXfs') inXfs = false; },
  });
  return kinds.map((id) => fmtKind(id, custom.get(id)));
}

function fmtKind(id, code) {
  if (id === 9 || id === 10) return 'percent';
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return 'date';
  if (id === 49) return 'text';
  if (code) {
    const c = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
    if (/[dmyhs]/i.test(c) && !/^[#0.,?%\s$€£()_*-]*$/.test(c)) return 'date';
    if (c.includes('%')) return 'percent';
  }
  return 'general';
}

function loadWorkbook(buf, opts = {}) {
  const zip = readZip(buf, opts.zipLimits);
  if (!zip.has('xl/workbook.xml')) {
    if (zip.has('xl/workbook.bin')) throw new WorkbookError('This is an .xlsb (binary) workbook. sheetxray reads .xlsx and .xlsm. In Excel use File → Save As → Excel Workbook (.xlsx).');
    if (zip.has('content.xml')) throw new WorkbookError('This looks like an OpenDocument (.ods) file. sheetxray reads .xlsx and .xlsm. Save it as .xlsx first.');
    throw new WorkbookError('This zip file is not an Excel workbook (xl/workbook.xml is missing).');
  }
  const wb = {
    sheets: [], names: [], tables: [], externalLinks: [], groups: [], styles: [], date1904: false,
    hasMacros: zip.has('xl/vbaProject.bin'), hasCharts: false, hasPivots: false, parseErrors: [],
    formulaCount: 0, cellCount: 0, sizeBytes: buf.length,
    sheetIndex: (name) => (sheetByName.get(String(name).toLowerCase()) ?? -1),
  };
  const sheetByName = new Map();
  const groupByKey = new Map();

  const wbRels = parseRels(zip.text('xl/_rels/workbook.xml.rels'), REL_BASE);
  const sst = parseSharedStrings(zip.text('xl/sharedStrings.xml'));
  wb.styles = parseStyles(zip.text('xl/styles.xml'));

  // ---- workbook.xml ------------------------------------------------------
  const sheetDefs = [];
  const extRefIds = [];
  let curName = null;
  parseXml(zip.text('xl/workbook.xml'), {
    open(n, a) {
      if (n === 'sheet') sheetDefs.push({ name: a.name || `Sheet${sheetDefs.length + 1}`, state: a.state || 'visible', rid: a.id });
      else if (n === 'workbookPr') wb.date1904 = a.date1904 === '1' || a.date1904 === 'true';
      else if (n === 'externalReference') extRefIds.push(a.id);
      else if (n === 'definedName') curName = { name: a.name, scope: a.localSheetId !== undefined ? +a.localSheetId : null, hidden: a.hidden === '1' || a.hidden === 'true', text: '' };
    },
    close(n) { if (n === 'definedName' && curName) { wb.names.push(curName); curName = null; } },
    text(t) { if (curName) curName.text += t; },
  });
  if (!sheetDefs.length) throw new WorkbookError('This workbook has no sheets.');

  function makeGroup(text, r, c, prefix) {
    if (text.charCodeAt(0) === 61) text = text.slice(1);
    let ast;
    try { ast = parseFormula(text, r, c); } catch (e) {
      if (wb.parseErrors.length < 50) wb.parseErrors.push({ text, error: e.message });
      ast = { t: 'bad', text };
    }
    const key = (prefix || '') + (ast.t === 'bad' ? 'BAD:' + text : toKey(ast));
    let g = groupByKey.get(key);
    if (g === undefined) {
      g = wb.groups.length;
      groupByKey.set(key, g);
      wb.groups.push({ id: g, key, ast, array: !!prefix, bad: ast.t === 'bad' });
    }
    return g;
  }

  // ---- sheets --------------------------------------------------------------
  sheetDefs.forEach((def, i) => {
    const sh = new Sheet(def.name, i, def.state);
    wb.sheets.push(sh);
    sheetByName.set(def.name.toLowerCase(), i);
  });

  sheetDefs.forEach((def, i) => {
    const rel = wbRels.get(def.rid);
    if (!rel) return;
    const sh = wb.sheets[i];
    const xml = zip.text(rel.path);
    if (xml == null) return;
    parseSheetXml(xml, sh, rel.path);
  });

  function parseSheetXml(xml, sh, sheetPath) {
    const shared = new Map(); // si -> group
    const pending = [];
    let rowNo = 0, rowHidden = false;
    let cell = null; // current <c>
    let inF = false, inV = false, inIs = false, inT = false;
    let fAttrs = null, fText = '', vText = '', isText = '';
    const tableRids = [];
    const sheetDir = sheetPath.slice(0, sheetPath.lastIndexOf('/') + 1);
    let formulas = 0;

    parseXml(xml, {
      open(n, a) {
        switch (n) {
          case 'row':
            rowNo = a.r ? +a.r : rowNo + 1;
            rowHidden = a.hidden === '1' || a.hidden === 'true';
            if (rowHidden) sh.hiddenRows.add(rowNo);
            break;
          case 'c': {
            let r = rowNo, c;
            if (a.r) { const p = parseCell(a.r); if (p) { r = p.r; c = p.c; } }
            cell = { r, c, t: a.t, s: a.s ? +a.s : 0 };
            fAttrs = null; fText = ''; vText = ''; isText = '';
            break;
          }
          case 'f': inF = true; fAttrs = a; fText = ''; break;
          case 'v': inV = true; vText = ''; break;
          case 'is': inIs = true; break;
          case 't': if (inIs) inT = true; break;
          case 'col': if ((a.hidden === '1' || a.hidden === 'true') && a.min) sh.hiddenCols.push([+a.min, +(a.max || a.min)]); break;
          case 'tablePart': if (a.id) tableRids.push(a.id); break;
          case 'drawing': case 'legacyDrawing': break;
          default: break;
        }
      },
      close(n) {
        if (n === 'f') inF = false;
        else if (n === 'v') inV = false;
        else if (n === 'is') inIs = false;
        else if (n === 't') inT = false;
        else if (n === 'c' && cell) {
          finishCell();
          cell = null;
        }
      },
      text(t) {
        if (inF) fText += t;
        else if (inV) vText += t;
        else if (inT) isText += t;
      },
    });

    function finishCell() {
      const t = cell.t;
      let k, v;
      if (t === 's') { k = 't'; v = sst[+vText]; if (v === undefined) { k = 'z'; v = null; } }
      else if (t === 'str') { k = 't'; v = decodeOoxmlEscapes(vText); }
      else if (t === 'inlineStr') { k = 't'; v = decodeOoxmlEscapes(isText); }
      else if (t === 'b') { k = 'b'; v = vText === '1'; }
      else if (t === 'e') { k = 'e'; v = vText; }
      else if (t === 'd') { k = 't'; v = vText; }
      else if (vText !== '') { k = 'n'; v = +vText; if (Number.isNaN(v)) { k = 't'; v = vText; } }
      else { k = 'z'; v = null; }
      let g = -1, arr = null;
      if (fAttrs) {
        const ft = fAttrs.t;
        if (ft === 'shared') {
          const si = fAttrs.si;
          if (fText) { g = makeGroup(fText, cell.r, cell.c); shared.set(si, g); }
          else if (shared.has(si)) g = shared.get(si);
          else g = -2; // master not seen yet: patch after the sheet is read
        } else if (ft === 'array') {
          if (fText) {
            g = makeGroup(fText, cell.r, cell.c, 'ARRAY:');
            const rg = fAttrs.ref ? parseRange(fAttrs.ref) : null;
            arr = rg ? { r2: rg.r2, c2: rg.c2 } : { r2: cell.r, c2: cell.c };
          }
        } else if (ft !== 'dataTable' && fText) g = makeGroup(fText, cell.r, cell.c);
      }
      if (k === 'z' && g === -1) return; // empty (styled-only) cell: nothing to store
      if (cell.c === undefined) return;
      const o = new Cell(cell.r, cell.c, k, v, g === -2 ? -1 : g, cell.s);
      if (arr) o.arr = arr;
      if (g === -2) pending.push({ cell: o, si: fAttrs.si });
      sh.cells.set(cellKey(cell.r, cell.c), o);
      if (cell.r < sh.minR) sh.minR = cell.r;
      if (cell.r > sh.maxR) sh.maxR = cell.r;
      if (cell.c < sh.minC) sh.minC = cell.c;
      if (cell.c > sh.maxC) sh.maxC = cell.c;
      if (g >= 0) formulas++;
    }

    for (const p of pending) { if (shared.has(p.si)) { p.cell.g = shared.get(p.si); formulas++; } }
    wb.formulaCount += formulas;
    wb.cellCount += sh.cells.size;
    // array formulas: mark the non-master cells in their range
    for (const c of sh.cells.values()) {
      if (c.arr) {
        for (let r = c.r; r <= c.arr.r2; r++) for (let cc = c.c; cc <= c.arr.c2; cc++) {
          if (r === c.r && cc === c.c) continue;
          let o = sh.cells.get(cellKey(r, cc));
          if (!o) { o = new Cell(r, cc, 'z', null, -1, 0); sh.cells.set(cellKey(r, cc), o); }
          o.ghost = true;
        }
      }
    }
    // tables
    const rels = parseRels(zip.text(`${sheetDir}_rels/${sheetPath.slice(sheetPath.lastIndexOf('/') + 1)}.rels`), sheetDir);
    for (const rid of tableRids) {
      const rel = rels.get(rid);
      const txml = rel && zip.text(rel.path);
      if (!txml) continue;
      const t = parseTable(txml, sh.index);
      if (t) { wb.tables.push(t); sh.tables.push(t); }
    }
  }

  wb.hasCharts = zip.names().some((n) => /^xl\/charts\//.test(n));
  wb.hasPivots = zip.names().some((n) => /^xl\/pivotTables\//.test(n));

  // ---- external links ------------------------------------------------------
  extRefIds.forEach((rid, k) => {
    const rel = wbRels.get(rid);
    const link = { index: k + 1, target: '', sheets: [] };
    if (rel) {
      const xml = zip.text(rel.path);
      const dir = rel.path.slice(0, rel.path.lastIndexOf('/') + 1);
      if (xml) {
        parseXml(xml, { open(n, a) { if (n === 'sheetName') link.sheets.push(a.val); } });
        const lr = parseRels(zip.text(`${dir}_rels/${rel.path.slice(rel.path.lastIndexOf('/') + 1)}.rels`), dir);
        for (const r of lr.values()) if (/externalLinkPath|oleObject|externalLink/i.test(r.type)) { link.target = r.target; break; }
      }
    }
    wb.externalLinks.push(link);
  });
  if (zip.names().some((n) => /^xl\/externalLinks\//.test(n)) && !wb.externalLinks.length) {
    wb.externalLinks.push({ index: 1, target: '(unknown)', sheets: [] });
  }

  return wb;
}

function parseTable(xml, sheetIndex) {
  const t = { name: '', sheet: sheetIndex, r1: 0, c1: 0, r2: 0, c2: 0, columns: [], headerRows: 1, totalsRows: 0 };
  parseXml(xml, {
    open(n, a) {
      if (n === 'table') {
        t.name = a.displayName || a.name || '';
        const rg = parseRange(a.ref || '');
        if (rg) Object.assign(t, rg);
        if (a.headerRowCount !== undefined) t.headerRows = +a.headerRowCount;
        if (a.totalsRowCount !== undefined) t.totalsRows = +a.totalsRowCount;
        else if (a.totalsRowShown === '1') t.totalsRows = 0;
      } else if (n === 'tableColumn') t.columns.push(decodeOoxmlEscapes(a.name || ''));
    },
  });
  return t.name && t.r1 ? t : null;
}

module.exports = { loadWorkbook, WorkbookError, Cell, Sheet };
