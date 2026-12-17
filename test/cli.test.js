'use strict';
// File reading (read-only, locked files, friendly errors) and the command line (scan, --json, exit codes).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readWorkbookFile, FriendlyError } = require('../src/open-file');
const { main, parseArgs } = require('../src/cli');
const { buildXlsx, zipFiles } = require('./helpers/xlsx');
const { FIXTURES } = require('./helpers/analyze');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheetxray-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const write = (name, data) => { const p = path.join(tmp, name); fs.writeFileSync(p, data); return p; };
const GOOD = buildXlsx({ sheets: [{ name: 'S', cells: { A1: 1, B1: { f: 'A1*2', v: 2 } } }] });

async function run(args) {
  const out = [], err = [];
  const code = await main(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('reads a normal file, including a path with spaces', () => {
  const dir = path.join(tmp, 'my budget folder'); fs.mkdirSync(dir);
  const p = path.join(dir, 'Budget 2024 (final).xlsx'); fs.writeFileSync(p, GOOD);
  const f = readWorkbookFile(p);
  assert.equal(f.name, 'Budget 2024 (final).xlsx');
  assert.equal(f.buffer.length, GOOD.length);
  assert.equal(f.readFromCopy, false);
});
test('NEVER modifies the spreadsheet: bytes and modified time are unchanged after a scan', async () => {
  const p = write('untouched.xlsx', GOOD);
  const before = { bytes: fs.readFileSync(p), mtime: fs.statSync(p).mtimeMs, size: fs.statSync(p).size };
  await run(['scan', p]);
  assert.deepEqual(fs.readFileSync(p), before.bytes);
  assert.equal(fs.statSync(p).mtimeMs, before.mtime);
  assert.equal(fs.statSync(p).size, before.size);
});
test('the reader only uses read operations on the original file', () => {
  const p = write('readonly.xlsx', GOOD);
  const calls = [];
  const spy = new Proxy(fs, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push(k); return t[k](...a); } : t[k]) });
  readWorkbookFile(p, { fs: spy });
  const writes = calls.filter((c) => /write|append|truncate|unlink|rename|chmod|utimes|rm$|rmdir|mkdir|copy/i.test(c));
  assert.deepEqual(writes, []);
});
test('a file locked by Excel is copied to a temp folder and the copy is read (then cleaned up)', () => {
  const p = write('locked.xlsx', GOOD);
  let tempDir = null;
  const fakeFs = Object.create(fs);
  fakeFs.readFileSync = (f, ...rest) => {
    if (f === p || f.endsWith('locked.xlsx')) { const e = new Error('EBUSY: resource busy or locked'); e.code = 'EBUSY'; throw e; }
    return fs.readFileSync(f, ...rest);
  };
  fakeFs.mkdtempSync = (...a) => { tempDir = fs.mkdtempSync(...a); return tempDir; };
  const f = readWorkbookFile(p, { fs: fakeFs });
  assert.equal(f.readFromCopy, true);
  assert.equal(f.buffer.length, GOOD.length);
  assert.equal(fs.existsSync(tempDir), false, 'temp copy removed');
  assert.ok(tempDir.startsWith(os.tmpdir()));
});
test('a locked file that cannot even be copied gives a plain explanation', () => {
  const p = write('locked2.xlsx', GOOD);
  const fakeFs = Object.create(fs);
  const locked = () => { const e = new Error('locked'); e.code = 'EBUSY'; throw e; };
  fakeFs.readFileSync = locked; fakeFs.copyFileSync = locked;
  assert.throws(() => readWorkbookFile(p, { fs: fakeFs }), /locked by another program \(probably Excel\)/);
});
test('Excel lock files (~$name.xlsx) are recognised', () => {
  assert.throws(() => readWorkbookFile(write('~$Budget.xlsx', 'x')), (e) => e instanceof FriendlyError && /lock file/.test(e.message));
});
test('an open workbook is noticed through its ~$ lock file (information only)', () => {
  const p = write('inuse.xlsx', GOOD); write('~$inuse.xlsx', 'x');
  assert.equal(readWorkbookFile(p).openInExcel, true);
});
test('friendly messages for unsupported types, missing files, folders, empty and disguised files', () => {
  assert.throws(() => readWorkbookFile(write('old.xls', 'x')), /\.xls/);
  assert.throws(() => readWorkbookFile(write('a.ods', 'x')), /OpenDocument/);
  assert.throws(() => readWorkbookFile(write('a.csv', 'x')), /CSV/);
  assert.throws(() => readWorkbookFile(write('a.xlsb', 'x')), /xlsb/);
  assert.throws(() => readWorkbookFile(path.join(tmp, 'nope.xlsx')), /can't find/);
  assert.throws(() => readWorkbookFile(tmp), /folder/);
  assert.throws(() => readWorkbookFile(write('empty.xlsx', '')), /empty/);
  assert.throws(() => readWorkbookFile(write('renamed.xlsx', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0, 0]))), /old binary Excel/);
  assert.throws(() => readWorkbookFile(write('notes.docx', 'x')), /does not look like an Excel/);
  assert.throws(() => readWorkbookFile(''), /Please give me/);
});
test('xlsm (macro-enabled) files are accepted, and macros are never run', async () => {
  const p = write('macro.xlsm', buildXlsx({ sheets: [{ name: 'S', cells: { A1: 1 } }], extraFiles: { 'xl/vbaProject.bin': 'MZ evil' } }));
  const r = await run(['scan', p, '--json']);
  assert.equal(JSON.parse(r.out).summary.hasMacros, true);
});

test('arguments are parsed, and mistakes are explained', () => {
  assert.deepEqual(parseArgs(['scan', 'a.xlsx', '--json']).json, true);
  assert.equal(parseArgs(['a b.xlsx', '--port', '5000', '--no-open']).port, 5000);
  assert.equal(parseArgs(['a.xlsx', '--no-open']).noOpen, true);
  assert.match(parseArgs(['--port', 'abc']).errors[0], /port/);
  assert.match(parseArgs(['--wat']).errors[0], /unknown option/);
  assert.match(parseArgs(['a.xlsx', 'b.xlsx']).errors[0], /too many files/);
});
test('--help and --version print and exit 0', async () => {
  const h = await run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /sheetxray scan <file\.xlsx>/);
  assert.match((await run(['-v'])).out, /^\d+\.\d+\.\d+$/);
  assert.equal((await run([])).code, 0);
});
test('scan: exit code 1 when High risks are found, 0 on a clean file, 2 when the file cannot be read', async () => {
  const bad = await run(['scan', path.join(FIXTURES, '02-personal-budget-MISTAKES.xlsx')]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /HIGH/);
  assert.match(bad.out, /Budget!E21/);
  const clean = await run(['scan', path.join(FIXTURES, '01-personal-budget-clean.xlsx')]);
  assert.equal(clean.code, 0);
  assert.match(clean.out, /No problems found/);
  const missing = await run(['scan', path.join(tmp, 'missing.xlsx')]);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /can't find/);
  const notZip = await run(['scan', write('fake.xlsx', 'this is not a zip at all, sorry')]);
  assert.equal(notZip.code, 2);
  assert.match(notZip.err, /not a zip/);
});
test('a Medium risk alone does not fail the scan (only High does)', async () => {
  const p = write('medium.xlsx', buildXlsx({ sheets: [{ name: 'S', cells: { A1: 5, B1: { f: 'A1*1.07', v: 0 } } }] }));
  const r = await run(['scan', p]);
  assert.equal(r.code, 0);
  assert.match(r.out, /MEDIUM/);
});
test('scan --json is valid, complete JSON for scripts', async () => {
  const r = await run(['scan', path.join(FIXTURES, '05-sales-model-MISTAKES.xlsx'), '--json']);
  const j = JSON.parse(r.out);
  assert.equal(j.file, '05-sales-model-MISTAKES.xlsx');
  assert.equal(j.summary.risks.high, 2);
  assert.equal(j.summary.sheets.length, 7);
  assert.ok(j.risks.every((x) => x.id && x.check && x.severity && x.sheet && x.range && x.title && x.what && x.why));
  assert.ok(j.risks.some((x) => x.check === 'circular-reference' && x.range === 'B10:E13'));
  assert.equal(r.code, 1);
});
test('--demo scans the built-in demo workbook, and refuses a file given at the same time', async () => {
  const r = await run(['scan', '--demo']);
  assert.equal(r.code, 1, 'the demo is full of deliberate mistakes');
  assert.match(r.out, /sheetxray-demo\.xlsx/); assert.match(r.out, /High 4/);
  const both = await run(['--demo', 'x.xlsx']);
  assert.equal(both.code, 2); assert.match(both.err, /do not give it a file/);
  const j = JSON.parse((await run(['scan', '--demo', '--json'])).out);
  assert.equal(j.summary.risks.high, 4);
});

test('report writes one self-contained html file and never touches the spreadsheet', async () => {
  const p = write('quarterly sales.xlsx', GOOD);
  const before = fs.readFileSync(p);
  const outFile = path.join(tmp, 'out report.html');
  const r = await run(['report', p, '-o', outFile]);
  assert.equal(r.code, 0); assert.match(r.out, /Wrote /);
  const html = fs.readFileSync(outFile, 'utf8');
  assert.match(html, /^<!doctype html>/i); assert.doesNotMatch(html, /<script/i); assert.doesNotMatch(html, /https?:\/\//);
  assert.ok(fs.readFileSync(p).equals(before), 'spreadsheet unchanged');
  // running it again replaces the earlier report
  assert.equal((await run(['report', p, '-o', outFile])).code, 0);
});

test('report refuses to overwrite the spreadsheet, a non-report file, or write a non-html name', async () => {
  const p = write('book.xlsx', GOOD);
  const same = await run(['report', p, '-o', p]);
  assert.equal(same.code, 2); assert.match(same.err, /\.html/);
  const sameHtml = write('notes.html', '<p>my own page</p>');
  const clash = await run(['report', p, '-o', sameHtml]);
  assert.equal(clash.code, 2); assert.match(clash.err, /not a sheetxray report/);
  assert.equal(fs.readFileSync(sameHtml, 'utf8'), '<p>my own page</p>');
  assert.equal((await run(['report', p, '-o', path.join(tmp, 'x.txt')])).code, 2);
});

test('report --demo writes the demo report', async () => {
  const outFile = path.join(tmp, 'demo.html');
  assert.equal((await run(['report', '--demo', '-o', outFile])).code, 0);
  assert.match(fs.readFileSync(outFile, 'utf8'), /Formula differs from its neighbours/);
});

test('--ai stops with a friendly message, and nothing is sent, when no AI is available', async () => {
  const out = [], err = [];
  const code = await main(['--ai', '--demo', '--no-open'], { out: (s) => out.push(s), err: (s) => err.push(s), detectProvider: () => null });
  assert.equal(code, 2); assert.match(err.join('\n'), /ANTHROPIC_API_KEY/); assert.match(err.join('\n'), /Nothing was sent/);
});

test('scan output survives hostile cell text (it is only ever printed as text)', async () => {
  const p = write('hostile.xlsx', buildXlsx({ sheets: [{ name: 'S', cells: { A1: '<script>x</script>', B1: 5, C1: { f: 'B1*1.5', v: 0 } } }] }));
  const r = await run(['scan', p]);
  assert.equal(r.code, 0);
});
