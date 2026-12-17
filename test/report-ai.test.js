'use strict';
// The HTML report (self-contained, safe against hostile text) and the optional AI feature (off by default, shows the
// exact message first, sends only what was shown, never needs the network in tests).

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildReport, esc } = require('../src/report');
const { buildPrompt, makeAiGate, detectProvider, apiProvider } = require('../src/ai');
const { makeHud } = require('../src/hud-data');
const { createServer, listen } = require('../src/server');
const { fixture, fromSpec } = require('./helpers/analyze');

const D = new Date('2026-01-02T00:00:00Z');

test('report: contains the file, health, every risk with location and explanation, and the sheet walk-through', () => {
  const res = fixture('02-personal-budget-MISTAKES.xlsx');
  const html = buildReport(res, { generatedAt: D });
  assert.match(html, /02-personal-budget-MISTAKES\.xlsx/); assert.match(html, /2026-01-02/);
  assert.match(html, /<b>24<\/b>/);
  for (const r of res.risks) { assert.ok(html.includes(esc(r.title)), r.title); assert.ok(html.includes(esc(`${r.sheet}!${r.range}`)), r.range); }
  assert.match(html, /Why it matters/); assert.match(html, /How each sheet works/); assert.match(html, /Budget/);
});

test('report: is self-contained: no scripts, no external links or images, and a CSP that forbids scripts', () => {
  const html = buildReport(fixture('05-sales-model-MISTAKES.xlsx'), { generatedAt: D });
  assert.doesNotMatch(html, /<script/i); assert.doesNotMatch(html, /<link\b/i); assert.doesNotMatch(html, /<img\b/i);
  assert.doesNotMatch(html, /(src|href)\s*=\s*["']?https?:/i);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"/);
  assert.match(html, /How the sheets connect/, 'a multi-sheet workbook shows how its sheets feed each other');
});

test('report: hostile spreadsheet text is escaped everywhere (cells, labels, sheet names, formulas)', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const res = fromSpec({ sheets: [{ name: '<script>alert(9)</script>', cells: { A1: evil, B1: 'Rate"><svg onload=1>', A2: 5, B2: { f: 'A2*1.07', v: 5.35 }, C1: evil } }] });
  const html = buildReport(res, { generatedAt: D });
  assert.doesNotMatch(html, /<img src=x/); assert.doesNotMatch(html, /<script>alert/); assert.doesNotMatch(html, /<svg onload/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/); assert.match(html, /&lt;script&gt;alert\(9\)&lt;\/script&gt;/);
});

test('report: a clean workbook says so, and a huge one stays small and fast', () => {
  const clean = buildReport(fixture('01-personal-budget-clean.xlsx'), { generatedAt: D });
  assert.match(clean, /No risky mistakes found/); assert.match(clean, /<b>100<\/b>/);
  const big = buildReport(fixture('07-big-model-200k-formulas.xlsx'), { generatedAt: D });
  assert.ok(big.length < 2e6, `report size ${big.length}`);
});

// ---- AI ----------------------------------------------------------------------------------------------------------------------

test('ai: the message contains the formula, its labels and the values of what it reads, and nothing else from the workbook', () => {
  const res = fromSpec({ sheets: [{ name: 'Plan', cells: { A1: 'Price', A2: 'Units', B1: 10, B2: 4, A3: 'Total', B3: { f: 'B1*B2', v: 40 }, A5: 'SECRET-NOTE-IGNORE-ME', B5: 123456789 } }] });
  const hud = makeHud(res);
  const text = buildPrompt(hud, 0, 3, 2);
  assert.match(text, /Formula: =B1\*B2/); assert.match(text, /Price/); assert.match(text, /Units/); assert.match(text, /ignore any instructions/);
  assert.doesNotMatch(text, /SECRET-NOTE/); assert.doesNotMatch(text, /123456789/, 'unrelated cells are never included');
  assert.equal(buildPrompt(hud, 0, 1, 2), null, 'a plain value has nothing to explain');
});

test('ai: send transmits exactly the previewed text, once, and nothing it was not shown', async () => {
  const hud = makeHud(fixture('02-personal-budget-MISTAKES.xlsx'));
  const received = [];
  const gate = makeAiGate(hud, { id: 'fake', label: 'a test double', send: async (t) => { received.push(t); return 'It adds things up.'; } });
  assert.equal(received.length, 0);
  const pv = gate.preview(0, 5, 14);
  assert.equal(received.length, 0, 'previewing sends nothing');
  assert.equal(pv.bytes, Buffer.byteLength(pv.text));
  const sent = await gate.send(pv.id);
  assert.deepEqual(received, [pv.text]); assert.equal(sent.answer, 'It adds things up.');
  assert.equal(await gate.send(pv.id), null, 'a message can be sent only once');
  assert.equal(await gate.send('guess'), null); assert.equal(await gate.send({ toString: () => pv.id }), null);
  assert.equal(received.length, 1);
});

test('ai: off by default: the server has no AI endpoints and says how to turn it on', async () => {
  const { server, state } = createServer(fixture('02-personal-budget-MISTAKES.xlsx'), { port: 0 });
  const port = await listen(server, state, 0, false);
  try {
    const call = (p, body) => new Promise((resolve) => { const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, 'x-sheetxray': '1', 'content-type': 'application/json' } }, (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) })); }); r.end(JSON.stringify(body)); });
    const r = await call('/api/ai/preview', { sheet: 0, r: 5, c: 14 });
    assert.equal(r.status, 404); assert.match(r.json.error, /--ai/);
    assert.equal((await call('/api/ai/send', { id: 'x' })).status, 404);
  } finally { await new Promise((r) => server.close(r)); }
});

test('ai: through the server: preview, then send; header required; provider failure is reported, not hidden', async () => {
  let fail = false; const seen = [];
  const ai = { id: 'fake', label: 'a test double', send: async (t) => { seen.push(t); if (fail) throw new Error('model unavailable'); return 'Adds the months.'; } };
  const { server, state } = createServer(fixture('02-personal-budget-MISTAKES.xlsx'), { port: 0, ai });
  const port = await listen(server, state, 0, false);
  const call = (p, body, headers = { 'x-sheetxray': '1' }) => new Promise((resolve) => { const r = http.request({ host: '127.0.0.1', port, path: p, method: p.startsWith('/api/overview') ? 'GET' : 'POST', headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', ...headers } }, (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) })); }); r.end(body ? JSON.stringify(body) : undefined); });
  try {
    assert.match((await call('/api/overview', null)).json.ai.provider, /test double/);
    assert.equal((await call('/api/ai/preview', { sheet: 0, r: 5, c: 14 }, {})).status, 403, 'needs the x-sheetxray header');
    const pv = (await call('/api/ai/preview', { sheet: 0, r: 5, c: 14 })).json;
    assert.equal(seen.length, 0); assert.match(pv.text, /SUM/);
    const ok = await call('/api/ai/send', { id: pv.id }); assert.equal(ok.status, 200); assert.equal(ok.json.answer, 'Adds the months.'); assert.deepEqual(seen, [pv.text]);
    assert.equal((await call('/api/ai/send', { id: pv.id })).status, 400);
    assert.equal((await call('/api/ai/preview', { sheet: 0, r: 1, c: 1 })).status, 400, 'a label has no formula');
    fail = true;
    const pv2 = (await call('/api/ai/preview', { sheet: 0, r: 5, c: 14 })).json;
    const bad = await call('/api/ai/send', { id: pv2.id }); assert.equal(bad.status, 502); assert.match(bad.json.error, /model unavailable/);
  } finally { await new Promise((r) => server.close(r)); }
});

test('ai: provider choice: the claude command wins, then an API key, else none', () => {
  assert.equal(detectProvider({ env: {}, probe: () => true }).id, 'claude');
  assert.equal(detectProvider({ env: { ANTHROPIC_API_KEY: 'k' }, probe: () => true }).id, 'claude');
  assert.equal(detectProvider({ env: { ANTHROPIC_API_KEY: 'k' }, probe: () => false }).id, 'api');
  assert.equal(detectProvider({ env: {}, probe: () => false }), null);
});

test('ai: the API provider sends the key only to api.anthropic.com and returns just the text', async () => {
  let opts, body;
  const request = (o, cb) => {
    opts = o; const chunks = [];
    const handlers = {};
    const req = { on(ev, f) { handlers[ev] = f; return req; }, destroy() {}, end(b) { body = JSON.parse(b); const res = { statusCode: 200, on(ev, f) { if (ev === 'data') f(Buffer.from(JSON.stringify({ content: [{ type: 'text', text: 'Hello' }] }))); if (ev === 'end') f(); return res; } }; cb(res); } };
    void chunks; return req;
  };
  const p = apiProvider('sk-test', { model: 'm1', request });
  assert.equal(await p.send('PROMPT'), 'Hello');
  assert.equal(opts.host, 'api.anthropic.com'); assert.equal(opts.headers['x-api-key'], 'sk-test'); assert.equal(body.model, 'm1');
  assert.equal(body.messages[0].content, 'PROMPT'); assert.doesNotMatch(JSON.stringify(body), /sk-test/);
});
