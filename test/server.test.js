'use strict';
// The local HUD server: it only answers on 127.0.0.1, rejects foreign Host headers and header-less POSTs, sends a
// strict CSP, serves the front-end files, never reflects spreadsheet text as markup, and only writes a sidecar file
// when asked. Uses real HTTP against a server started on a random port.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, listen, CSP } = require('../src/server');
const { fixture, fromSpec } = require('./helpers/analyze');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheetxray-srv-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function start(result, opts = {}) {
  const { server, state } = createServer(result, { port: 0, ...opts });
  const port = await listen(server, state, 0, false);
  state.port = port;
  return { server, port, close: () => new Promise((r) => server.close(r)) };
}
function request(port, { method = 'GET', url = '/', headers = {}, body = null, host } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { host: host || `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject); if (body !== null) req.write(body); req.end();
  });
}
const get = (port, url, headers = {}) => request(port, { url, headers: { 'x-sheetxray': '1', ...headers } });
const postJson = (port, url, obj, headers = {}) => request(port, { method: 'POST', url, body: JSON.stringify(obj), headers: { 'content-type': 'application/json', 'x-sheetxray': '1', ...headers } });

test('server: binds to 127.0.0.1 only', async () => {
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'));
  try { assert.equal(s.server.address().address, '127.0.0.1'); } finally { await s.close(); }
});

test('server: serves the page and scripts with a strict CSP and no sniffing', async () => {
  const s = await start(fixture('01-personal-budget-clean.xlsx'));
  try {
    const page = await get(s.port, '/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.equal(page.headers['content-security-policy'], CSP);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.match(CSP, /default-src 'none'/); assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval/);
    for (const f of ['/style.css', '/js/app.js', '/js/dom.js', '/js/sheetmap.js', '/js/grid.js']) assert.equal((await get(s.port, f)).status, 200, f);
    assert.equal((await get(s.port, '/js/../server.js')).status, 404);
    assert.equal((await get(s.port, '/..%2fserver.js')).status, 404);
    assert.equal((await get(s.port, '/nothing')).status, 404);
  } finally { await s.close(); }
});

test('server: the front end has no inline script, no inline style, and never uses innerHTML', () => {
  const dir = path.join(__dirname, '..', 'src', 'hud');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'inline <script>');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'inline style attribute');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'inline event handler');
  for (const f of fs.readdirSync(path.join(dir, 'js'))) {
    const src = fs.readFileSync(path.join(dir, 'js', f), 'utf8');
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/, f);
  }
});

test('server: a foreign Host header (DNS rebinding) is refused', async () => {
  const s = await start(fixture('01-personal-budget-clean.xlsx'));
  try {
    for (const host of ['evil.example', `evil.example:${s.port}`, `127.0.0.1:${s.port + 1}`]) {
      const r = await request(s.port, { url: '/api/overview', host, headers: { 'x-sheetxray': '1' } });
      assert.equal(r.status, 403, `host "${host}"`);
    }
    assert.equal((await request(s.port, { url: '/api/overview', host: `localhost:${s.port}` })).status, 200);
  } finally { await s.close(); }
});

test('server: a cross-site browser request to the API is refused', async () => {
  const s = await start(fixture('01-personal-budget-clean.xlsx'));
  try {
    assert.equal((await get(s.port, '/api/overview', { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await get(s.port, '/api/overview', { 'sec-fetch-site': 'same-origin' })).status, 200);
  } finally { await s.close(); }
});

test('server: every POST needs the x-sheetxray header, JSON, and a local origin', async () => {
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'));
  try {
    const id = (await get(s.port, '/api/risks')).json.risks[0].id;
    const noHeader = await request(s.port, { method: 'POST', url: '/api/dismiss', body: JSON.stringify({ id }), headers: { 'content-type': 'application/json' } });
    assert.equal(noHeader.status, 403);
    const wrongValue = await postJson(s.port, '/api/dismiss', { id }, { 'x-sheetxray': '0' });
    assert.equal(wrongValue.status, 403);
    const form = await request(s.port, { method: 'POST', url: '/api/dismiss', body: 'id=x', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-sheetxray': '1' } });
    assert.equal(form.status, 415);
    const foreign = await postJson(s.port, '/api/dismiss', { id }, { origin: 'https://evil.example' });
    assert.equal(foreign.status, 403);
    assert.equal((await get(s.port, '/api/risks')).json.risks.find((r) => r.id === id).dismissed, false, 'nothing was dismissed by the refused requests');
    assert.equal((await postJson(s.port, '/api/dismiss', { id }, { origin: `http://127.0.0.1:${s.port}` })).status, 200);
  } finally { await s.close(); }
});

test('server: oversized and malformed POST bodies are refused', async () => {
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'));
  try {
    assert.equal((await postJson(s.port, '/api/dismiss', { id: 'x'.repeat(20000) })).status, 413);
    const bad = await request(s.port, { method: 'POST', url: '/api/dismiss', body: '{nope', headers: { 'content-type': 'application/json', 'x-sheetxray': '1' } });
    assert.equal(bad.status, 400);
    assert.equal((await postJson(s.port, '/api/dismiss', { id: 'no-such-risk' })).status, 400);
    assert.equal((await request(s.port, { method: 'PUT', url: '/api/overview', headers: { 'x-sheetxray': '1' } })).status, 405);
    assert.equal((await request(s.port, { method: 'POST', url: '/index.html', body: '{}', headers: { 'content-type': 'application/json', 'x-sheetxray': '1' } })).status, 404);
  } finally { await s.close(); }
});

test('server: the API answers for a real workbook and rejects nonsense numbers politely', async () => {
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'));
  try {
    const ov = (await get(s.port, '/api/overview')).json;
    assert.equal(ov.file, '02-personal-budget-MISTAKES.xlsx'); assert.equal(ov.risks.high, 4);
    assert.equal(ov.filePath, undefined, 'the full path on disk is not sent to the browser');
    const map = (await get(s.port, '/api/map')).json; assert.equal(map.sheets.length, 2);
    const sm = (await get(s.port, '/api/sheet/0/map')).json; assert.ok(sm.blocks.length > 5); assert.ok(sm.width > 0 && sm.height > 0);
    assert.equal((await get(s.port, '/api/sheet/9/map')).status, 404);
    assert.equal((await get(s.port, '/api/sheet/-1/map')).status, 404);
    const cells = (await get(s.port, '/api/sheet/0/cells?r1=1&c1=1&r2=30&c2=15')).json; assert.ok(cells.cells.length > 50);
    // absurd windows are clamped, not honoured
    const huge = await get(s.port, '/api/sheet/0/cells?r1=1&c1=1&r2=99999999&c2=99999999'); assert.equal(huge.status, 200); assert.ok(huge.json.r2 <= 1048576);
    assert.equal((await get(s.port, '/api/sheet/0/cells?r1=abc&c1=-5&r2=NaN')).status, 200);
    const cell = (await get(s.port, '/api/cell?sheet=0&r=21&c=5')).json; assert.equal(cell.addr, 'E21'); assert.ok(cell.risks.length >= 2); assert.match(cell.formula.english, /\S/);
    assert.equal((await get(s.port, '/api/cell?sheet=0&r=zzz&c=1')).status, 404, 'garbage coordinates are an error, not silently A1');
    assert.equal((await get(s.port, '/api/trace?sheet=0&r=x&c=1')).status, 400);
    assert.equal((await get(s.port, '/api/cell?sheet=77&r=1&c=1')).status, 404);
    assert.equal((await get(s.port, '/api/block?id=99999')).status, 404);
    assert.equal((await get(s.port, '/api/block?id=-3')).status, 404);
    const tr = (await get(s.port, '/api/trace?sheet=0&r=21&c=5&dir=back')).json; assert.ok(tr.ids.length > 0);
    assert.equal((await get(s.port, '/api/trace?sheet=44&r=1&c=1')).status, 400);
    assert.ok((await get(s.port, '/api/search?q=SUM')).json.results.length > 0);
    assert.deepEqual((await get(s.port, '/api/search?q=')).json.results, []);
    assert.equal((await get(s.port, '/api/nope')).status, 404);
  } finally { await s.close(); }
});

test('server: dismissing a risk changes the counts and the health score, and bringing it back restores them', async () => {
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'));
  try {
    const before = (await get(s.port, '/api/overview')).json;
    const id = before.topRisks.find((r) => r.severity === 'high').id;
    const after = (await postJson(s.port, '/api/dismiss', { id })).json.overview;
    assert.equal(after.risks.high, before.risks.high - 1); assert.ok(after.health > before.health); assert.equal(after.dismissedCount, 1);
    assert.equal((await get(s.port, '/api/risks')).json.risks.find((r) => r.id === id).dismissed, true);
    const back = (await postJson(s.port, '/api/dismiss', { id, dismissed: false })).json.overview;
    assert.deepEqual(back.risks, before.risks); assert.equal(back.health, before.health);
  } finally { await s.close(); }
});

test('server: dismissals are saved next to the file only when asked, and never touch the spreadsheet', async () => {
  const src = path.join(__dirname, 'fixtures', '02-personal-budget-MISTAKES.xlsx');
  const file = path.join(tmp, 'copy.xlsx'); fs.copyFileSync(src, file);
  const original = fs.readFileSync(file); const sidecar = file + '.sheetxray.json';
  const s = await start(fixture('02-personal-budget-MISTAKES.xlsx'), { filePath: file });
  try {
    const id = (await get(s.port, '/api/risks')).json.risks[0].id;
    await postJson(s.port, '/api/dismiss', { id });
    assert.equal(fs.existsSync(sidecar), false, 'nothing is written until the person opts in');
    assert.equal((await postJson(s.port, '/api/persist', { persist: true })).status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(sidecar, 'utf8')).dismissed, [id]);
    assert.equal((await postJson(s.port, '/api/persist', { persist: false })).status, 200);
    assert.equal(fs.existsSync(sidecar), false);
    assert.ok(fs.readFileSync(file).equals(original), 'the spreadsheet is byte-for-byte unchanged');
  } finally { await s.close(); }
  // a saved sidecar is picked up by the next run, and junk in it is ignored
  fs.writeFileSync(sidecar, JSON.stringify({ dismissed: ['nope', 42, null] }));
  const s2 = await start(fixture('02-personal-budget-MISTAKES.xlsx'), { filePath: file });
  try { assert.equal((await get(s2.port, '/api/overview')).json.dismissedCount, 0); } finally { await s2.close(); }
});

test('server: text from a spreadsheet comes back as JSON data, never as markup', async () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const res = fromSpec({ sheets: [{ name: 'S', cells: { A1: evil, B1: 5, C1: { f: 'B1*2', v: 10 } } }] });
  const s = await start(res);
  try {
    const r = await get(s.port, '/api/search?q=img');
    assert.match(r.headers['content-type'], /application\/json/);
    assert.ok(r.json.results.some((x) => x.title.includes('<img')), 'shown literally as data');
    const page = await get(s.port, '/'); assert.doesNotMatch(page.text, /onerror/);
  } finally { await s.close(); }
});

test('server: if the port is taken, the next free one is used (unless --port was explicit)', async () => {
  const a = await start(fixture('01-personal-budget-clean.xlsx'));
  try {
    const { server, state } = createServer(fixture('01-personal-budget-clean.xlsx'), { port: a.port });
    const p = await listen(server, state, a.port, false); assert.notEqual(p, a.port); server.close();
    const second = createServer(fixture('01-personal-budget-clean.xlsx'), { port: a.port });
    await assert.rejects(listen(second.server, second.state, a.port, true), /EADDRINUSE/);
  } finally { await a.close(); }
});

test('server: the real command path hands the file location to the server, so "remember dismissals" is offered', async () => {
  const { analyzeFile } = require('../src/analyze-file');
  const { startServer } = require('../src/server');
  const file = path.join(tmp, 'budget.xlsx'); fs.copyFileSync(path.join(__dirname, 'fixtures', '01-personal-budget-clean.xlsx'), file);
  const result = analyzeFile(file);
  assert.equal(result.sourcePath, path.resolve(file));
  const running = await startServer(result, { open: false, log: () => {} });
  try {
    assert.equal((await get(running.port, '/api/overview')).json.hasPath, true);
  } finally { await new Promise((r) => running.server.close(r)); process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM'); }
});

test('server: searching a named range jumps to the cell it points at, not to A1 of the first sheet', async () => {
  const res = fromSpec({
    sheets: [{ name: 'First', cells: { A1: 1 } }, { name: 'Rates and Taxes', cells: { C7: 0.2, D1: { f: 'C7*2', v: 0.4 } } }],
    names: [{ name: 'TaxRate', ref: "'Rates and Taxes'!$C$7" }, { name: 'Plain', ref: 'First!$A$1' }],
  });
  const s = await start(res);
  try {
    const hit = (await get(s.port, '/api/search?q=TaxRate')).json.results.find((x) => x.type === 'name');
    assert.deepEqual([hit.sheet, hit.r, hit.c], [1, 7, 3]);
    const plain = (await get(s.port, '/api/search?q=Plain')).json.results.find((x) => x.type === 'name');
    assert.deepEqual([plain.sheet, plain.r, plain.c], [0, 1, 1]);
  } finally { await s.close(); }
});

test('server: the front end ignores answers that arrive after the person has moved on', () => {
  const dir = path.join(__dirname, '..', 'src', 'hud', 'js');
  const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  assert.match(app, /seq !== selSeq/, 'selection answers are checked against the newest request');
  for (const f of ['wbmap.js', 'sheetmap.js', 'grid.js']) assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /if \(stale\(\)\)/, f + ' checks it is still the current view after loading');
});

test('server: the front end never calls /api/ai/send without a preview step, shows the exact text, and hides the feature when AI is off', () => {
  const dir = path.join(__dirname, '..', 'src', 'hud', 'js');
  const files = fs.readdirSync(dir);
  const users = files.filter((f) => /\/api\/ai\//.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(users, ['ai.js'], 'only ai.js talks to the AI endpoints');
  const ai = fs.readFileSync(path.join(dir, 'ai.js'), 'utf8');
  assert.equal(ai.match(/\/api\/ai\/send/g).length, 1, 'one place sends');
  assert.ok(ai.indexOf('/api/ai/preview') < ai.indexOf('/api/ai/send'), 'preview comes first');
  assert.match(ai, /post\('\/api\/ai\/send', \{ id: p\.id \}\)/, 'send carries only the id of the previewed message');
  assert.match(ai, /function openDialog\(p, d, A, opener\)[\s\S]*onclick: send/, 'send is only reachable from the dialog that shows the text');
  assert.match(ai, /role: 'dialog'/); assert.match(ai, /'aria-modal': 'true'/); assert.match(ai, /e\.key === 'Escape'/);
  assert.match(ai, /This exact text will be sent to \$\{p\.provider\}\. Nothing else from your workbook is sent\./);
  assert.match(ai, /AI explanation \(from \$\{a\.provider\}\)\. AI can be wrong\./);
  assert.match(ai, /if \(!A\.S\.overview\.ai \|\| !d\.formula\) return null/, 'hidden when AI is off');
  assert.doesNotMatch(ai, /innerHTML|outerHTML|insertAdjacentHTML/);
});
