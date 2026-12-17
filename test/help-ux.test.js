'use strict';
// The first-time-user help in the HUD: the welcome, the tour, the help popup, the plain-English wording, the empty
// states, safe handling of blocked browser storage, and that spreadsheet text can never become markup. The HUD's own
// scripts are run unchanged against a tiny pretend browser (test/helpers/fake-dom.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { install, loadHud } = require('./helpers/fake-dom');
const { fixture } = require('./helpers/analyze');
const { makeHud } = require('../src/hud-data');
const { healthScore } = require('../src/risks');

const env = install();
const hud = loadHud();
test.after(() => hud.cleanup());
const HUD_SRC = path.join(__dirname, '..', 'src', 'hud', 'js');
const read = (f) => fs.readFileSync(path.join(HUD_SRC, f), 'utf8');

const baseState = (over = {}) => ({ overview: { file: 'book.xlsx', hasPath: false, ai: null }, risks: [], sideTab: 'detail', detail: null, view: 'grid', trace: null, ai: null, persist: false, keepScroll: false, ...over });
const stubActions = (S) => ({ S, reveal() {}, dismiss() {}, selectBlock() {}, trace() {}, setSideTab() {}, repaintSide() {}, setPersist() {}, refreshNote() {}, setView: async () => {} });
const risk = (o = {}) => ({ id: 'r1', check: 'inconsistent-formula', severity: 'high', sheet: 'S', sheetIndex: 0, range: 'B2', title: 'Formula differs from its neighbours', what: 'B2 holds =A1.', why: 'It is a slip.', todo: 'Compare it with its neighbours.', count: 1, r: 2, c: 2, dismissed: false, ...o });
const el = (n) => n.all();

// ---- the wording ----------------------------------------------------------------------------------------------------------------

test('welcome: says what sheetxray did, lists the three things to do, and has Show me around and Skip', async () => {
  const copy = await hud.imp('copy.js');
  assert.equal(copy.WELCOME.lead, 'I read your spreadsheet and drew a map of how it works. Nothing left your computer.');
  assert.equal(copy.WELCOME.things.length, 3);
  const text = copy.WELCOME.things.map((t) => t.join(' ')).join(' ').toLowerCase();
  assert.match(text, /problems/); assert.match(text, /click any cell/); assert.match(text, /map/);
  const help = await hud.imp('help.js');
  help.openWelcome(stubActions(baseState()));
  const dialog = env.doc.querySelector('.modal');
  assert.equal(dialog.getAttribute('role'), 'dialog'); assert.equal(dialog.getAttribute('aria-modal'), 'true');
  const buttons = dialog.querySelectorAll('button').map((b) => b.textContent);
  assert.deepEqual(buttons, ['Skip', 'Show me around']);
  assert.match(dialog.textContent, /Nothing left your computer/);
  dialog.querySelector('button').click(); // Skip
  assert.equal(env.doc.querySelector('.modal-back'), null, 'closed');
  assert.equal(help.welcomeSeen(), true, 'and remembered');
});

test('tour: 4 to 6 short plain steps that point at real parts of the page, and cover the features the brief names', async () => {
  const { TOUR } = await hud.imp('copy.js');
  assert.ok(TOUR.length >= 4 && TOUR.length <= 6, `${TOUR.length} steps`);
  const joined = TOUR.map((s) => `${s.title} ${s.text}`).join(' ').toLowerCase();
  for (const word of ['health', 'risk', 'grid', 'sheet map', 'search']) assert.ok(joined.includes(word), word);
  const sources = fs.readdirSync(HUD_SRC).map(read).join('\n') + fs.readFileSync(path.join(HUD_SRC, '..', 'index.html'), 'utf8');
  for (const s of TOUR) {
    const sentences = s.text.split(/[.!?]+\s/).filter(Boolean).length;
    assert.ok(sentences <= 3, `"${s.title}" is ${sentences} sentences`);
    const cls = [...s.target.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
    for (const c of cls) assert.ok(sources.includes(c), `tour step "${s.title}" targets .${c}, which exists in the page code`);
  }
  const tour = read('tour.js');
  assert.match(tour, /ArrowRight/); assert.match(tour, /ArrowLeft/); assert.match(tour, /Escape/);
  for (const label of ['Skip tour', 'Back', 'Next', 'Done']) assert.ok(tour.includes(label), label);
});

test('help: lists the keyboard shortcuts and answers the four common questions', async () => {
  const { SHORTCUTS, FAQ } = await hud.imp('copy.js');
  const keys = SHORTCUTS.map((s) => s[0]).join(' | ');
  for (const k of ['/', 'Arrow', 'n and p', 'Esc', '?']) assert.ok(keys.includes(k), k);
  for (const q of ['What is this?', 'Is my file safe?', 'Why is something marked as a risk?', 'How do I fix it?']) assert.ok(FAQ.some(([x]) => x === q), q);
  const help = await hud.imp('help.js');
  help.openHelp(stubActions(baseState()));
  const dlg = env.doc.querySelector('.modal');
  assert.equal(dlg.getAttribute('aria-label'), 'Help');
  assert.equal(dlg.querySelectorAll('details.faq').length, FAQ.length);
  assert.equal(dlg.querySelectorAll('table.keys tr').length, SHORTCUTS.length);
  assert.match(dlg.textContent, /Show me around/);
  dlg.querySelectorAll('button').find((b) => b.textContent === 'Close').click();
  assert.equal(env.doc.querySelector('.modal-back'), null);
  assert.match(read('app.js'), /class: 'help-btn'/, 'the ? button is in the header');
  assert.match(read('app.js'), /e\.key === '\?'/, 'and the ? key opens help');
});

test('plain English: none of the explanatory text uses tool jargon', async () => {
  const copy = await hud.imp('copy.js');
  const strings = [];
  const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  for (const [k, v] of Object.entries(copy)) if (typeof v !== 'function') walk(v);
  assert.ok(strings.length > 50);
  const banned = /\b(dependenc\w*|precedents?|dependents?|blocks?|r1c1|ast|nodes?|graph|tokens?|parse[rd]?|cardinality|DOM)\b/i;
  for (const s of strings) assert.doesNotMatch(s, banned, s);
  // and the risk advice that comes from the server
  const { ADVICE, SEVERITY, HEALTH_LINE } = require('../src/risks/advice');
  for (const s of [...Object.values(ADVICE), ...Object.values(SEVERITY), HEALTH_LINE]) assert.doesNotMatch(s, banned, s);
});

test('every view has a tip saying what it is for, and every kind of risk has a "what to check" line', async () => {
  const { VIEW_NOTES, TAB_TITLES, LEGEND, HEALTH } = await hud.imp('copy.js');
  for (const v of ['overview', 'wbmap', 'sheet', 'grid']) { assert.ok(VIEW_NOTES[v].length > 30, v); assert.ok(TAB_TITLES[v], v); }
  assert.equal(VIEW_NOTES.sheet, 'Each box is a group of cells that calculate the same way. Arrows show what feeds what. Click a box to see its cells.');
  assert.deepEqual(LEGEND.map((l) => l[0]), ['input', 'calc', 'output', 'unused', 'risk', 'xsheet']);
  assert.match(HEALTH.line, /100 means no problems/);
  const { ADVICE } = require('../src/risks/advice');
  const checks = new Set(); for (const f of fs.readdirSync(path.join(__dirname, '..', 'src', 'risks'))) for (const m of fs.readFileSync(path.join(__dirname, '..', 'src', 'risks', f), 'utf8').matchAll(/check: '([a-z-]+)'/g)) checks.add(m[1]);
  assert.ok(checks.size >= 14);
  for (const c of checks) assert.ok(ADVICE[c], `advice for ${c}`);
  for (const r of fixture('02-personal-budget-MISTAKES.xlsx').risks) assert.ok(r.todo && r.todo.length > 20, r.check);
});

test('health score text agrees with the real score for many combinations', async () => {
  const { healthBreakdown } = await hud.imp('copy.js');
  for (let h = 0; h <= 6; h++) for (let m = 0; m <= 9; m++) for (let l = 0; l <= 12; l++) {
    const fake = [...Array(h).fill({ severity: 'high' }), ...Array(m).fill({ severity: 'medium' }), ...Array(l).fill({ severity: 'low' })];
    assert.equal(healthBreakdown({ high: h, medium: m, low: l }).score, healthScore(fake), `${h}/${m}/${l}`);
  }
  assert.equal(makeHud(fixture('02-personal-budget-MISTAKES.xlsx')).overview().health, 24);
});

// ---- empty and in-between states -----------------------------------------------------------------------------------------------

test('empty states: nothing selected, no risks, everything dismissed, no search results', async () => {
  const { renderSide } = await hud.imp('side.js'); const { EMPTY } = await hud.imp('copy.js');
  const render = (S) => { const side = env.doc.createElement('aside'); renderSide(side, stubActions(S)); return side.textContent; };
  assert.match(render(baseState({ view: 'grid' })), /Click any cell in the grid to see where its number comes from/);
  assert.match(render(baseState({ view: 'sheet' })), /Click any cell or box to see where its number comes from/);
  assert.match(render(baseState({ sideTab: 'risks' })), /No problems found\. That doesn't prove the file is perfect, but the usual mistakes aren't here\./);
  assert.match(render(baseState({ sideTab: 'risks', risks: [risk({ dismissed: true })] })), /Everything left has been dismissed/);
  assert.match(EMPTY.noSearch, /Try a cell like B14/);
  assert.match(read('search.js'), /EMPTY\.noSearch/);
});

test('overview: a clean workbook says no problems were found; a risky one says what to do next', async () => {
  const { renderOverview } = await hud.imp('overview.js');
  const stage = env.doc.createElement('div');
  renderOverview(stage, makeHud(fixture('01-personal-budget-clean.xlsx')).overview(), stubActions(baseState()));
  assert.match(stage.textContent, /No problems found\. That doesn't prove the file is perfect/);
  assert.match(stage.textContent, /formula groups/);
  renderOverview(stage, makeHud(fixture('02-personal-budget-MISTAKES.xlsx')).overview(), stubActions(baseState()));
  assert.match(stage.textContent, /Problems found/); assert.match(stage.textContent, /Worst first\. Click one to jump to the cell/);
});

test('risk cards explain why it matters and what to check, in plain words', async () => {
  const { riskCard } = await hud.imp('side.js');
  const card = riskCard(risk(), stubActions(baseState()));
  assert.match(card.textContent, /Why this matters\. It is a slip\./); assert.match(card.textContent, /What to check\. Compare it with its neighbours\./);
  const noAdvice = riskCard(risk({ todo: '' }), stubActions(baseState()));
  assert.doesNotMatch(noAdvice.textContent, /What to check/);
});

// ---- safety -------------------------------------------------------------------------------------------------------------------

test('hostile spreadsheet text shows up as plain text, never as elements', async () => {
  const { renderSide, riskCard } = await hud.imp('side.js'); const { renderOverview } = await hud.imp('overview.js');
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const bad = risk({ title: evil, what: evil, why: evil, todo: evil, sheet: evil, range: evil });
  const side = env.doc.createElement('aside');
  renderSide(side, stubActions(baseState({ sideTab: 'risks', risks: [bad] })));
  const stage = env.doc.createElement('div');
  const ov = makeHud(fixture('02-personal-budget-MISTAKES.xlsx')).overview(); ov.file = evil; ov.sheets[0].name = evil; ov.topRisks = [bad];
  renderOverview(stage, ov, stubActions(baseState()));
  for (const root of [side, stage, riskCard(bad, stubActions(baseState()))]) {
    assert.ok(root.textContent.includes('<img src=x onerror=alert(1)>'), 'the text is shown as written');
    assert.deepEqual(el(root).map((e) => e.localName).filter((t) => ['img', 'script', 'iframe', 'svg'].includes(t) && !(t === 'svg')), [], 'and created no dangerous elements');
  }
  assert.ok(!fs.readdirSync(HUD_SRC).some((f) => /innerHTML|outerHTML|insertAdjacentHTML/.test(read(f))));
});

test('blocked or full browser storage never crashes: it only means "not remembered"', async () => {
  for (const mode of ['blocked', 'full']) {
    const e2 = install({ storage: mode });
    const store = await hud.imp('store.js'); const help = await hud.imp('help.js');
    assert.equal(store.load('k'), null); assert.equal(store.save('k', '1'), false); if (mode === 'blocked') assert.equal(store.forget('k'), false);
    assert.equal(help.welcomeSeen(), false);
    help.openWelcome(stubActions(baseState()));
    e2.doc.querySelector('.modal button').click(); // Skip: saving fails silently
    assert.equal(e2.doc.querySelector('.modal-back'), null);
    help.openHelp(stubActions(baseState()));
    assert.ok(e2.doc.querySelector('.modal'), 'help still opens');
    e2.doc.querySelector('.modal').querySelectorAll('button').find((b) => b.textContent === 'Close').click();
  }
  const ok = install();
  const store = await hud.imp('store.js');
  assert.equal(store.save(store.KEYS.welcome, '1'), true); assert.equal(store.load(store.KEYS.welcome), '1'); assert.equal(store.forget(store.KEYS.welcome), true); assert.equal(store.load(store.KEYS.welcome), null);
  assert.ok(ok);
});

test('the first visit shows the welcome once; the terminal gives three plain lines; scan and report explain the score', async () => {
  const app = read('app.js');
  assert.match(app, /if \(!welcomeSeen\(\)\) openWelcome\(A\)/);
  const { startServer } = require('../src/server');
  const lines = []; const running = await startServer(fixture('01-personal-budget-clean.xlsx'), { open: false, log: (s) => lines.push(s) });
  await new Promise((r) => running.server.close(r)); process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Open http:\/\/127\.0\.0\.1:\d+\/ in your browser/); assert.match(lines[1], /Nothing leaves this computer/); assert.match(lines[2], /Ctrl\+C/);
  const { formatScan } = require('../src/scan');
  assert.match(formatScan(fixture('02-personal-budget-MISTAKES.xlsx')), /How to read this: 100 means no problems were found.*High = the numbers are probably wrong/s);
  const { buildReport } = require('../src/report');
  const html = buildReport(fixture('02-personal-budget-MISTAKES.xlsx'));
  assert.match(html, /How to read this report/); assert.match(html, /What to check:/); assert.match(html, /A risk is a prompt to look, not proof of a mistake/);
});
