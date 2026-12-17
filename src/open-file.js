'use strict';
// Gets the bytes of a workbook off the disk, read-only. Friendly errors for the usual Windows trouble:
// paths with spaces, long paths, Excel lock files (~$name.xlsx), and files Excel has open and locked
// (then we read a temporary copy instead). The original file is never opened for writing.

const nodefs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

class FriendlyError extends Error {}

const UNSUPPORTED = {
  '.xls': 'This is an old binary .xls file. sheetxray reads .xlsx and .xlsm. In Excel use File → Save As → Excel Workbook (.xlsx), then try again.',
  '.xlsb': 'This is a binary .xlsb workbook. sheetxray reads .xlsx and .xlsm. In Excel use File → Save As → Excel Workbook (.xlsx).',
  '.ods': 'This is an OpenDocument (.ods) spreadsheet. sheetxray reads .xlsx and .xlsm. Save it as .xlsx first (LibreOffice: File → Save As).',
  '.csv': 'This is a CSV text file, which has no formulas to look at. sheetxray needs an .xlsx workbook.',
  '.numbers': 'This is an Apple Numbers file. Export it as Excel (.xlsx) first.',
  '.gsheet': 'This is a Google Sheets shortcut, not a file with data in it. In Google Sheets use File → Download → Microsoft Excel (.xlsx).',
};
const SUPPORTED = new Set(['.xlsx', '.xlsm', '.xltx', '.xltm']);
const MAX_BYTES = 1024 * 1024 * 1024;
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'ETXTBSY', 'EMFILE']);

function longPath(p) {
  if (process.platform === 'win32' && p.length > 240 && !p.startsWith('\\\\?\\')) {
    return p.startsWith('\\\\') ? '\\\\?\\UNC\\' + p.slice(2) : '\\\\?\\' + p;
  }
  return p;
}

/** Returns { buffer, name, path, readFromCopy, openInExcel } or throws FriendlyError. */
function readWorkbookFile(input, { fs = nodefs } = {}) {
  if (!input) throw new FriendlyError('Please give me an .xlsx file, e.g.  sheetxray budget.xlsx');
  const abs = path.resolve(input);
  const name = path.basename(abs);
  const ext = path.extname(abs).toLowerCase();
  if (name.startsWith('~$')) {
    throw new FriendlyError(`"${name}" is not a workbook, it is the small lock file Excel creates while a workbook is open. Pick the real file next to it (without the ~$).`);
  }
  if (UNSUPPORTED[ext]) throw new FriendlyError(UNSUPPORTED[ext]);
  if (ext && !SUPPORTED.has(ext) && ext !== '.zip') throw new FriendlyError(`"${name}" does not look like an Excel workbook (${ext}). sheetxray reads .xlsx and .xlsm files.`);

  const p = longPath(abs);
  let st;
  try { st = fs.statSync(p); } catch (e) {
    if (e.code === 'ENOENT') throw new FriendlyError(`I can't find "${input}". Check the spelling, or drag the file into the terminal to paste its path.`);
    if (LOCKED.has(e.code)) throw new FriendlyError(`I'm not allowed to look at "${input}" (${e.code}).`);
    throw new FriendlyError(`Could not open "${input}": ${e.message}`);
  }
  if (st.isDirectory()) throw new FriendlyError(`"${input}" is a folder. Give me the .xlsx file itself.`);
  if (st.size > MAX_BYTES) throw new FriendlyError('This file is over 1 GB. sheetxray will not load it in one piece.');
  if (st.size === 0) throw new FriendlyError(`"${name}" is empty (0 bytes). Excel may not have finished saving it.`);

  let buffer, readFromCopy = false;
  try {
    buffer = fs.readFileSync(p); // default flag is 'r': read-only
  } catch (e) {
    if (!LOCKED.has(e.code)) throw new FriendlyError(`Could not read "${input}": ${e.message}`);
    // Excel has it locked: copy it somewhere private and read the copy
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheetxray-'));
    const tmp = path.join(dir, 'copy.xlsx');
    try {
      fs.copyFileSync(p, tmp);
      buffer = fs.readFileSync(tmp);
      readFromCopy = true;
    } catch (e2) {
      throw new FriendlyError(`"${name}" is locked by another program (probably Excel) and I could not copy it. Close it in Excel, or save a copy under a new name, and try again.`);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e3) { /* temp cleanup is best effort */ }
    }
  }
  if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0xd0cf11e0) {
    throw new FriendlyError(`"${name}" is an old binary Excel file (or password-protected) renamed to ${ext || 'no extension'}. Open it in Excel and use Save As → .xlsx.`);
  }
  let openInExcel = false;
  try { openInExcel = fs.existsSync(path.join(path.dirname(abs), '~$' + name)); } catch (e) { /* not important */ }
  return { buffer, name, path: abs, readFromCopy, openInExcel };
}

module.exports = { readWorkbookFile, FriendlyError, longPath };
