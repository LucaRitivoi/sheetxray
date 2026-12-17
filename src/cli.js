'use strict';
// Command line: parses arguments and runs scan / the HUD. Exit codes for scan: 0 = no high risks,
// 1 = high-severity risks found, 2 = could not read the file.

const fs = require('node:fs');
const path = require('node:path');
const { analyzeFile, analyzeBuffer, FriendlyError } = require('./analyze-file');
const { formatScan, toJson } = require('./scan');
const pkg = require('../package.json');

const HELP = `sheetxray ${pkg.version}: see inside any spreadsheet

Usage
  sheetxray <file.xlsx>              analyse the file and open the interactive map in your browser
  sheetxray scan <file.xlsx>         print a summary and the risk list here (no browser)
  sheetxray scan <file.xlsx> --json  machine-readable output, for scripts and CI
  sheetxray report <file.xlsx>       write one self-contained HTML report you can email (-o name.html)
  sheetxray --demo                   open a demo workbook full of deliberate mistakes (also works with scan and report)

Options
  --port <n>    port for the local map (default 4848)
  --no-open     start the map but do not open the browser
  --ai          offer optional AI explanations in the map. Off by default. You see exactly what would be sent
                and must click Send each time. Uses the claude command if installed, or ANTHROPIC_API_KEY.
  -h, --help    show this help
  -v, --version show the version

Exit code for "scan": 0 = no high-severity risks, 1 = high-severity risks found, 2 = could not read the file.
sheetxray never changes your spreadsheet and nothing leaves your computer.`;

function parseArgs(argv) {
  const o = { cmd: null, file: null, json: false, noOpen: false, port: null, help: false, version: false, demo: false, ai: false, out: null, errors: [] };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--json') o.json = true;
    else if (a === '--no-open') o.noOpen = true;
    else if (a === '--demo') o.demo = true;
    else if (a === '--ai') o.ai = true;
    else if (a === '--port') { const v = argv[++i]; if (!/^\d+$/.test(v || '') || +v < 1 || +v > 65535) o.errors.push('--port needs a number between 1 and 65535'); else o.port = +v; }
    else if (a === '-o' || a === '--output') { o.out = argv[++i]; if (!o.out) o.errors.push('-o needs a file name'); }
    else if (a.startsWith('-') && a.length > 1) o.errors.push(`unknown option ${a} (try --help)`);
    else rest.push(a);
  }
  if (rest[0] === 'scan' || rest[0] === 'report') o.cmd = rest.shift();
  o.file = rest[0] || null;
  if (o.demo && o.file) o.errors.push('--demo opens the built-in demo workbook, so do not give it a file as well.');
  else if (rest.length > 1) o.errors.push(`too many files: ${rest.join(' ')}. Give me one workbook at a time (put paths with spaces in "quotes").`);
  return o;
}

async function main(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(s + '\n'));
  const err = io.err || ((s) => process.stderr.write(s + '\n'));
  const o = parseArgs(argv);
  if (o.help || (!argv.length)) { out(HELP); return 0; }
  if (o.version) { out(pkg.version); return 0; }
  if (o.errors.length) { err('sheetxray: ' + o.errors.join('\nsheetxray: ')); return 2; }
  try {
    let result, reportName;
    if (o.demo) {
      // the demo is a copy of the budget fixture that is shipped inside the package; it has no path on disk to save next to
      const buf = fs.readFileSync(path.join(__dirname, 'demo', 'demo-budget.xlsx'));
      result = analyzeBuffer(buf, { name: 'sheetxray-demo.xlsx', size: buf.length });
      reportName = 'sheetxray-demo-report.html';
    } else {
      result = analyzeFile(o.file);
      reportName = require('./report').defaultReportName(result.summary.file);
    }
    if (o.cmd === 'scan') {
      if (o.json) out(JSON.stringify(toJson(result), null, 2));
      else out(formatScan(result, { color: !!process.stdout.isTTY && !process.env.NO_COLOR, width: Math.min(100, process.stdout.columns || 92) }));
      return result.summary.risks.high > 0 ? 1 : 0;
    }
    if (o.cmd === 'report') {
      const { buildReport, writeReportFile } = require('./report');
      const written = writeReportFile(buildReport(result), o.out || reportName, { inputPath: o.demo ? null : o.file });
      out(`Wrote ${written}`);
      out('It is one self-contained file: no scripts, nothing to install. Open it in a browser or attach it to an email.');
      return 0;
    }
    let ai = null;
    if (o.ai) {
      const { detectProvider } = require('./ai');
      ai = (io.detectProvider || detectProvider)();
      if (!ai) { err('sheetxray: --ai needs either the \`claude\` command installed or the ANTHROPIC_API_KEY environment variable. Nothing was sent anywhere. Run without --ai to use sheetxray fully offline.'); return 2; }
      out(`AI explanations are ON, using ${ai.label}. Nothing is sent until you have read the exact text in the map and click Send.`);
    }
    const { startServer } = require('./server');
    await startServer(result, { port: o.port, open: !o.noOpen, log: out, ai, filePath: o.demo ? false : undefined });
    return null;
  } catch (e) {
    if (e instanceof FriendlyError || e.friendly) { err('sheetxray: ' + e.message); return 2; }
    throw e;
  }
}

module.exports = { main, parseArgs, HELP };
