'use strict';
// Tiny .xlsx writer for tests, so tests never depend on spreadsheets that are not in the repo.
// Not a general library: it writes just enough of the format to exercise sheetxray.
//
//   buildXlsx({
//     sheets: [{ name, state?, cells: { A1: 5, B1: 'text', C1: { f: 'A1*2', v: 10 }, ... },
//                hiddenRows?: [3], hiddenCols?: [[2,3]], tables?: [{ name, ref, columns: [...] }] }],
//     names?: [{ name, ref, sheet? }], externalLinks?: [{ target, sheets }], styles?: ..., date1904? })
//
// Cell values: number | string | boolean | { f, v, t?, shared?, array? } | { raw: '<c .../>' } | null
//   shared formula master: { f: 'B2*2', shared: { ref: 'C2:C5', si: 0 }, v }   follower: { shared: { si: 0 }, v }
//   array formula:         { f: 'A1:A3*2', array: 'C1:C3', v }
//   cached string result:  { f, v: 'abc' }   cached error: { f, v: '#DIV/0!', t: 'e' }
//   style index:           { v: 45000, s: 1 }  (s 1 = date, 2 = percent)

const zlib = require('node:zlib');
const { parseCell, addr, colToLetters } = require('../../src/addr');

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// files: { 'path': string|Buffer }  ->  zip Buffer
function zipFiles(files, { store = false } = {}) {
  const chunks = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = store ? data : zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(store ? 0 : 8, 8); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    chunks.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(store ? 0 : 8, 10); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function buildXlsx(spec) {
  const sst = [], sstIndex = new Map();
  const str = (s) => { if (!sstIndex.has(s)) { sstIndex.set(s, sst.length); sst.push(s); } return sstIndex.get(s); };
  const files = {};
  const sheets = spec.sheets;
  const ct = ['<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'];
  const wbRels = [];
  let tableCount = 0;

  sheets.forEach((sh, i) => {
    const rows = new Map();
    for (const [a, v] of Object.entries(sh.cells || {})) {
      const p = parseCell(a);
      if (!p) throw new Error('bad address ' + a);
      if (!rows.has(p.r)) rows.set(p.r, []);
      rows.get(p.r).push({ c: p.c, a, v });
    }
    const hiddenRows = new Set(sh.hiddenRows || []);
    for (const r of hiddenRows) if (!rows.has(r)) rows.set(r, []);
    let sd = '';
    for (const r of [...rows.keys()].sort((x, y) => x - y)) {
      const cells = rows.get(r).sort((x, y) => x.c - y.c);
      sd += `<row r="${r}"${hiddenRows.has(r) ? ' hidden="1"' : ''}>`;
      for (const { a, v } of cells) sd += cellXml(a, v, str);
      sd += '</row>';
    }
    const cols = (sh.hiddenCols || []).map(([a, b]) => `<col min="${a}" max="${b}" width="9" hidden="1" customWidth="1"/>`).join('');
    const relIds = [];
    let tableParts = '';
    (sh.tables || []).forEach((t) => {
      tableCount++;
      const tid = tableCount;
      files[`xl/tables/table${tid}.xml`] = `<?xml version="1.0" encoding="UTF-8"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${tid}" name="${esc(t.name)}" displayName="${esc(t.name)}" ref="${t.ref}" totalsRowShown="0"><tableColumns count="${t.columns.length}">${t.columns.map((c, k) => `<tableColumn id="${k + 1}" name="${esc(c)}"/>`).join('')}</tableColumns></table>`;
      ct.push(`<Override PartName="/xl/tables/table${tid}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
      relIds.push(`<Relationship Id="rIdT${tid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${tid}.xml"/>`);
      tableParts += `<tablePart r:id="rIdT${tid}"/>`;
    });
    if (relIds.length) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relIds.join('')}</Relationships>`;
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${sd}</sheetData>${tableParts ? `<tableParts count="${sh.tables.length}">${tableParts}</tableParts>` : ''}</worksheet>`;
    ct.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    wbRels.push(`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`);
  });

  const extRefs = [];
  (spec.externalLinks || []).forEach((l, k) => {
    const id = k + 1;
    files[`xl/externalLinks/externalLink${id}.xml`] = `<?xml version="1.0" encoding="UTF-8"?><externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><externalBook r:id="rId1"><sheetNames>${(l.sheets || ['Sheet1']).map((s) => `<sheetName val="${esc(s)}"/>`).join('')}</sheetNames></externalBook></externalLink>`;
    files[`xl/externalLinks/_rels/externalLink${id}.xml.rels`] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLinkPath" Target="${esc(l.target)}" TargetMode="External"/></Relationships>`;
    wbRels.push(`<Relationship Id="rIdE${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink" Target="externalLinks/externalLink${id}.xml"/>`);
    extRefs.push(`<externalReference r:id="rIdE${id}"/>`);
  });

  const names = (spec.names || []).map((nm) => `<definedName name="${esc(nm.name)}"${nm.sheet !== undefined ? ` localSheetId="${nm.sheet}"` : ''}${nm.hidden ? ' hidden="1"' : ''}>${esc(nm.ref)}</definedName>`).join('');
  files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${spec.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${extRefs.length ? `<externalReferences>${extRefs.join('')}</externalReferences>` : ''}${names ? `<definedNames>${names}</definedNames>` : ''}</workbook>`;
  wbRels.push('<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>');
  wbRels.push('<Relationship Id="rIdSt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join('')}</Relationships>`;
  files['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  files['xl/sharedStrings.xml'] = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">${sst.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;
  // style 0 = general, 1 = date (numFmt 14), 2 = percent (numFmt 9)
  files['xl/styles.xml'] = '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>';
  ct.push('<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>');
  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ct.join('')}</Types>`;
  Object.assign(files, spec.extraFiles || {});
  return zipFiles(files);
}

function cellXml(a, v, str) {
  if (v === null || v === undefined) return `<c r="${a}"/>`;
  if (typeof v === 'number') return `<c r="${a}"><v>${v}</v></c>`;
  if (typeof v === 'boolean') return `<c r="${a}" t="b"><v>${v ? 1 : 0}</v></c>`;
  if (typeof v === 'string') return `<c r="${a}" t="s"><v>${str(v)}</v></c>`;
  if (v.raw) return v.raw;
  const s = v.s ? ` s="${v.s}"` : '';
  let fx = '';
  if (v.shared) fx = `<f t="shared"${v.shared.ref ? ` ref="${v.shared.ref}"` : ''} si="${v.shared.si}"${v.f !== undefined ? '' : '/'}>${v.f !== undefined ? esc(v.f) + '</f>' : ''}`;
  else if (v.array) fx = `<f t="array" ref="${v.array}">${esc(v.f)}</f>`;
  else if (v.f !== undefined) fx = `<f>${esc(v.f)}</f>`;
  if (v.f === undefined && !v.shared && !v.array) { // plain constant with options (style / explicit text)
    if (typeof v.v === 'string') return `<c r="${a}"${s} t="s"><v>${str(v.v)}</v></c>`;
    return `<c r="${a}"${s}><v>${v.v}</v></c>`;
  }
  let t = '', val = '';
  if (v.v !== undefined) {
    if (v.t === 'e') { t = ' t="e"'; val = `<v>${esc(v.v)}</v>`; }
    else if (typeof v.v === 'string') { t = ' t="str"'; val = `<v>${esc(v.v)}</v>`; }
    else if (typeof v.v === 'boolean') { t = ' t="b"'; val = `<v>${v.v ? 1 : 0}</v>`; }
    else val = `<v>${v.v}</v>`;
  }
  return `<c r="${a}"${s}${t}>${fx}${val}</c>`;
}

// Column of formulas with the same shared formula, e.g. sharedColumn('C', 2, 5, 'A2*B2')
function sharedColumn(col, r1, r2, f, valueFn) {
  const out = {};
  for (let r = r1; r <= r2; r++) {
    const v = valueFn ? valueFn(r) : 0;
    out[col + r] = r === r1 ? { f, shared: { ref: `${col}${r1}:${col}${r2}`, si: 0 }, v } : { shared: { si: 0 }, v };
  }
  return out;
}

module.exports = { buildXlsx, zipFiles, sharedColumn, crc32, addr, colToLetters };
