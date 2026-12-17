'use strict';
// Minimal read-only zip reader (node:zlib only). Reads the central directory, inflates entries on demand,
// and refuses zip bombs (cap on each entry, on the total, and on the compression ratio).

const zlib = require('node:zlib');

const LIMITS = {
  maxEntryBytes: 480 * 1024 * 1024, // one XML part; also keeps us under V8's string length limit
  maxTotalBytes: 1024 * 1024 * 1024, // 1 GB across everything we inflate
  maxRatio: 1000, // compressed -> uncompressed
  ratioFloorBytes: 16 * 1024 * 1024, // ratio only matters once an entry is this big
  maxEntries: 200000,
};

class ZipError extends Error {}

function readZip(buf, limits = {}) {
  const lim = { ...LIMITS, ...limits };
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    if (buf.length >= 22 && buf.readUInt32LE(0) === 0x06054b50) { /* empty zip */ } else {
      throw new ZipError('This is not a zip-based file (.xlsx files are zip archives).');
    }
  }
  // End of central directory record: scan backwards (a comment of up to 64 KB may follow it).
  let eocd = -1;
  const lowest = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('The zip directory is missing or damaged.');
  let count = buf.readUInt16LE(eocd + 10);
  let cdSize = buf.readUInt32LE(eocd + 12);
  let cdOffset = buf.readUInt32LE(eocd + 16);
  // Zip64 locator sits right before the EOCD.
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) {
    const z64 = Number(buf.readBigUInt64LE(eocd - 20 + 8));
    if (z64 + 56 <= buf.length && buf.readUInt32LE(z64) === 0x06064b50) {
      count = Number(buf.readBigUInt64LE(z64 + 32));
      cdSize = Number(buf.readBigUInt64LE(z64 + 40));
      cdOffset = Number(buf.readBigUInt64LE(z64 + 48));
    }
  }
  if (count > lim.maxEntries) throw new ZipError('The zip has too many entries.');
  if (cdOffset + cdSize > buf.length) throw new ZipError('The zip directory is damaged.');

  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError('The zip directory is damaged.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    let compSize = buf.readUInt32LE(p + 20);
    let size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    let offset = buf.readUInt32LE(p + 42);
    const name = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
    // Zip64 extra field carries the 64-bit values that did not fit.
    let e = p + 46 + nameLen;
    const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = buf.readUInt16LE(e), len = buf.readUInt16LE(e + 2);
      if (id === 1) {
        let q = e + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (compSize === 0xffffffff) { compSize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (offset === 0xffffffff) { offset = Number(buf.readBigUInt64LE(q)); q += 8; }
      }
      e += 4 + len;
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // directory
    const key = name.replace(/\\/g, '/');
    entries.set(key, { name: key, method, compSize, size, offset, encrypted: (flags & 1) !== 0 });
  }

  let total = 0;
  const lowerIndex = new Map();
  for (const k of entries.keys()) lowerIndex.set(k.toLowerCase(), k);

  function find(name) {
    if (entries.has(name)) return entries.get(name);
    const k = lowerIndex.get(name.toLowerCase());
    return k ? entries.get(k) : null;
  }

  function read(name) {
    const ent = find(name);
    if (!ent) return null;
    if (ent.encrypted) throw new ZipError('This file is password-protected. sheetxray cannot open encrypted workbooks.');
    if (ent.size > lim.maxEntryBytes) throw new ZipError(`The zip entry "${ent.name}" is too large to be safe to open.`);
    if (ent.size > lim.ratioFloorBytes && ent.size / Math.max(1, ent.compSize) > lim.maxRatio) {
      throw new ZipError(`The zip entry "${ent.name}" looks like a zip bomb (compression ratio is absurd).`);
    }
    total += ent.size;
    if (total > lim.maxTotalBytes) throw new ZipError('The workbook would expand to more than 1 GB; refusing to open it.');
    const o = ent.offset;
    if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw new ZipError(`The zip entry "${ent.name}" is damaged.`);
    const dataStart = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    const raw = buf.subarray(dataStart, dataStart + ent.compSize);
    let out;
    if (ent.method === 0) out = Buffer.from(raw);
    else if (ent.method === 8) {
      try {
        // maxOutputLength guards against entries that lie about their size
        out = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(lim.maxEntryBytes, ent.size + 1024) });
      } catch (err) {
        throw new ZipError(`Could not unpack "${ent.name}": ${err.code === 'ERR_BUFFER_TOO_LARGE' ? 'it is bigger than the zip says' : err.message}`);
      }
    } else throw new ZipError(`The zip entry "${ent.name}" uses an unsupported compression method (${ent.method}).`);
    return out;
  }

  return {
    names: () => [...entries.keys()],
    has: (n) => !!find(n),
    size: (n) => (find(n) ? find(n).size : 0),
    read,
    text: (n) => { const b = read(n); return b ? decodeText(b) : null; },
  };
}

// XML parts are UTF-8 (sometimes with a BOM); UTF-16 is rare but legal.
function decodeText(b) {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.toString('utf8', 3);
  return b.toString('utf8');
}

module.exports = { readZip, ZipError, LIMITS };
