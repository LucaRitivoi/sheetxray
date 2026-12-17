'use strict';
// Command line: parses arguments and runs scan / the HUD. Exit codes for scan: 0 = no high risks,
// 1 = high-severity risks found, 2 = could not read the file.

const { analyzeFile, FriendlyError } = require('./analyze-file');
const { formatScan, toJson } = require('./scan');
const pkg = require('../package.json');

const HELP = `sheetxray ${pkg.version}: see inside any spreadsheet

Usage
  sheetxray <file.xlsx>              analyse the file and open the interactive map in your browser
  sheetxray scan <file.xlsx>         print a summary and the risk list here (no browser)
  sheetxray scan <file.xlsx> --json  machine-readable output, for scripts and CI
  sheetxray report <file.xlsx>       write one self-contained HTML report (coming in a later version)
  sheetxray --demo                   open a demo workbook full of deliberate mistakes (coming later)

Options
  --port <n>    port for the local map (default 4848)
  --no-open     start the map but do not open the browser
  -h, --help    show this help
  -v, --version show the version

Exit code for "scan": 0 = no high-severity risks, 1 = high-severity risks found, 2 = could not read the file.
sheetxray never changes your spreadsheet and nothing leaves your computer.`;

function parseArgs(argv) {
  const o = { cmd: null, file: null, json: false, noOpen: false, port: null, help: false, version: false, demo: false, out: null, errors: [] };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--json') o.json = true;
    else if (a === '--no-open') o.noOpen = true;
    else if (a === '--demo') o.demo = true;
    else if (a === '--port') { const v = argv[++i]; if (!/^\d+$/.test(v || '') || +v < 1 || +v > 65535) o.errors.push('--port needs a number between 1 and 65535'); else o.port = +v; }
    else if (a === '-o' || a === '--output') { o.out = argv[++i]; if (!o.out) o.errors.push('-o needs a file name'); }
    else if (a.startsWith('-') && a.length > 1) o.errors.push(`unknown option ${a} (try --help)`);
    else rest.push(a);
  }
  if (rest[0] === 'scan' || rest[0] === 'report') o.cmd = rest.shift();
  o.file = rest[0] || null;
  if (rest.length > 1) o.errors.push(`too many files: ${rest.join(' ')}. Give me one workbook at a time (put paths with spaces in "quotes").`);
  return o;
}

async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s + '\n'));
  const err = io.err || ((s) => process.stderr.write(s + '\n'));
  const o = parseArgs(argv);
  if (o.help || (!argv.length)) { out(HELP); return 0; }
  if (o.version) { out(pkg.version); return 0; }
  if (o.errors.length) { err('sheetxray: ' + o.errors.join('\nsheetxray: ')); return 2; }
  if (o.demo) { err('The built-in demo arrives in milestone 3. For now, try:  sheetxray <your file.xlsx>'); return 2; }
  if (o.cmd === 'report') { err('The HTML report arrives in milestone 3. For now use  sheetxray scan <file.xlsx>  or open the map.'); return 2; }

  try {
    const result = analyzeFile(o.file);
    if (o.cmd === 'scan') {
      if (o.json) out(JSON.stringify(toJson(result), null, 2));
      else out(formatScan(result, { color: !!process.stdout.isTTY && !process.env.NO_COLOR, width: Math.min(100, process.stdout.columns || 92) }));
      return result.summary.risks.high > 0 ? 1 : 0;
    }
    let startServer;
    try { ({ startServer } = require('./server')); } catch (e) {
      if (e.code !== 'MODULE_NOT_FOUND') throw e;
      err('The interactive map is the next milestone. For now use:  sheetxray scan <file.xlsx>');
      return 2;
    }
    await startServer(result, { port: o.port, open: !o.noOpen, log: out });
    return null;
  } catch (e) {
    if (e instanceof FriendlyError) { err('sheetxray: ' + e.message); return 2; }
    throw e;
  }
}

module.exports = { main, parseArgs, HELP };
