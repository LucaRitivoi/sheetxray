'use strict';
// The local HUD server. It only ever binds to 127.0.0.1, checks the Host header (so a web page cannot reach it
// through DNS rebinding), requires a custom "x-sheetxray: 1" header on every POST (so a web page cannot post to
// it cross-site), and sends a strict Content-Security-Policy. It serves the HUD files and a small JSON API.
// Nothing here ever writes to the spreadsheet. The only file it may write is "<file>.sheetxray.json", and only
// when the person clicks "save dismissals next to the file".

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { makeHud } = require('./hud-data');
const { makeAiGate } = require('./ai');

const HUD_DIR = path.join(__dirname, 'hud');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const DEFAULT_PORT = 4848;
const MAX_BODY = 8 * 1024;

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "connect-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

function loadStatic() {
  const files = new Map();
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), prefix + e.name + '/');
      else if (TYPES[path.extname(e.name)]) files.set('/' + prefix + e.name, { type: TYPES[path.extname(e.name)], body: fs.readFileSync(path.join(dir, e.name)) });
    }
  };
  walk(HUD_DIR, '');
  if (files.has('/index.html')) files.set('/', files.get('/index.html'));
  return files;
}

function sidecarPath(filePath) { return filePath ? filePath + '.sheetxray.json' : null; }

function readSidecar(filePath) {
  const p = sidecarPath(filePath);
  try {
    if (!p || !fs.existsSync(p) || fs.statSync(p).size > 1024 * 1024) return [];
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(j.dismissed) ? j.dismissed.filter((x) => typeof x === 'string').slice(0, 5000) : [];
  } catch (e) { return []; }
}

function createServer(result, { port, filePath = null, ai = null } = {}) {
  const statics = loadStatic();
  const hud = makeHud(result, { dismissed: readSidecar(filePath) });
  const gate = ai ? makeAiGate(hud, ai) : null; // optional AI explanations: only exists when started with --ai
  let persist = false; // the person asked to keep dismissals next to the file
  if (filePath && fs.existsSync(sidecarPath(filePath))) persist = true;
  const state = { port };

  const baseHeaders = () => ({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  });
  const send = (res, status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { ...baseHeaders(), 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  };
  const json = (res, status, obj) => send(res, status, JSON.stringify(obj));
  const fail = (res, status, msg) => json(res, status, { error: msg });

  function hostAllowed(host) {
    if (!host) return false;
    return host === `127.0.0.1:${state.port}` || host === `localhost:${state.port}`;
  }

  function readBody(req, cb) {
    let size = 0; const chunks = [];
    let done = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { if (!done) { done = true; cb(new Error('too large')); } req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (done) return; done = true; try { cb(null, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { cb(new Error('bad json')); } });
    req.on('error', () => { if (!done) { done = true; cb(new Error('read error')); } });
  }

  function api(req, res, url) {
    const q = Object.fromEntries(url.searchParams);
    const p = url.pathname;
    const int = (v) => (v === undefined ? NaN : Number.parseInt(v, 10));
    let m;
    if (p === '/api/overview') return json(res, 200, { ...hud.overview(), persist, hasPath: !!filePath, ai: gate ? { provider: gate.provider.label } : null });
    if (p === '/api/map') return json(res, 200, hud.workbookMap());
    if ((m = /^\/api\/sheet\/(\d+)\/map$/.exec(p))) { const d = hud.sheetMap(+m[1]); return d ? json(res, 200, d) : fail(res, 404, 'no such sheet'); }
    if ((m = /^\/api\/sheet\/(\d+)\/grid$/.exec(p))) { const d = hud.gridInfo(+m[1]); return d ? json(res, 200, d) : fail(res, 404, 'no such sheet'); }
    if ((m = /^\/api\/sheet\/(\d+)\/cells$/.exec(p))) { const d = hud.gridWindow(+m[1], q); return d ? json(res, 200, d) : fail(res, 404, 'no such sheet'); }
    if (p === '/api/cell') { const d = hud.cellDetail(int(q.sheet), int(q.r), int(q.c)); return d ? json(res, 200, d) : fail(res, 404, 'no such cell'); }
    if (p === '/api/block') { const d = hud.blockDetail(int(q.id)); return d ? json(res, 200, d) : fail(res, 404, 'no such block'); }
    if (p === '/api/trace') { const d = hud.trace(q); return d ? json(res, 200, d) : fail(res, 400, 'bad trace'); }
    if (p === '/api/risks') return json(res, 200, { risks: hud.allRisks(), persist });
    if (p === '/api/search') return json(res, 200, { results: hud.search(q.q) });
    return fail(res, 404, 'not found');
  }

  function apiPost(req, res, url) {
    if (req.headers['x-sheetxray'] !== '1') return fail(res, 403, 'missing x-sheetxray header');
    const ct = String(req.headers['content-type'] || '');
    if (!/^application\/json\b/i.test(ct)) return fail(res, 415, 'send JSON');
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${state.port}` && origin !== `http://localhost:${state.port}`) return fail(res, 403, 'bad origin');
    return readBody(req, (err, body) => {
      if (err) return fail(res, err.message === 'too large' ? 413 : 400, err.message);
      if (url.pathname === '/api/dismiss') {
        if (!hud.setDismissed(body.id, body.dismissed !== false)) return fail(res, 400, 'unknown risk');
        if (persist) writeSidecar();
        return json(res, 200, { ok: true, overview: { ...hud.overview(), persist } });
      }
      if (url.pathname === '/api/ai/preview' || url.pathname === '/api/ai/send') {
        if (!gate) return fail(res, 404, 'AI explanations are off. Start sheetxray with --ai to turn them on.');
        if (url.pathname === '/api/ai/preview') {
          const p = gate.preview(Number.parseInt(body.sheet, 10), Number.parseInt(body.r, 10), Number.parseInt(body.c, 10));
          return p ? json(res, 200, p) : fail(res, 400, 'that cell has no formula to explain');
        }
        return gate.send(body.id).then((a) => (a ? json(res, 200, a) : fail(res, 400, 'unknown or already used message: preview it again')), (e) => fail(res, 502, e.message));
      }
      if (url.pathname === '/api/persist') {
        if (!filePath) return fail(res, 400, 'no file path to save next to');
        persist = body.persist === true;
        if (persist) { if (!writeSidecar()) return fail(res, 500, 'could not write next to the file'); } else { try { fs.unlinkSync(sidecarPath(filePath)); } catch (e) { if (e.code !== 'ENOENT') return fail(res, 500, 'could not remove the saved file'); } }
        return json(res, 200, { ok: true, persist, path: sidecarPath(filePath) });
      }
      return fail(res, 404, 'not found');
    });
  }

  function writeSidecar() {
    try { fs.writeFileSync(sidecarPath(filePath), JSON.stringify({ version: 1, note: 'sheetxray: risks dismissed in the map. Safe to delete.', dismissed: hud.dismissedIds() }, null, 2)); return true; } catch (e) { return false; }
  }

  const server = http.createServer((req, res) => {
    try {
      if (!hostAllowed(req.headers.host)) return fail(res, 403, 'bad host');
      let url;
      try { url = new URL(req.url, `http://127.0.0.1:${state.port}`); } catch (e) { return fail(res, 400, 'bad url'); }
      const site = req.headers['sec-fetch-site'];
      if (url.pathname.startsWith('/api/') && site && site !== 'same-origin' && site !== 'none') return fail(res, 403, 'cross-site request');
      if (req.method === 'POST') return url.pathname.startsWith('/api/') ? apiPost(req, res, url) : fail(res, 404, 'not found');
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method not allowed');
      if (url.pathname.startsWith('/api/')) return api(req, res, url);
      const f = statics.get(url.pathname);
      if (!f) return fail(res, 404, 'not found');
      res.writeHead(200, { ...baseHeaders(), 'Content-Type': f.type, 'Content-Length': f.body.length });
      return res.end(req.method === 'HEAD' ? undefined : f.body);
    } catch (e) {
      return fail(res, 500, 'internal error');
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { server, state, hud };
}

function listen(server, state, port, strict) {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const attempt = (p) => {
      state.port = p;
      const onError = (e) => {
        if (e.code === 'EADDRINUSE' && !strict && tries < 20) { tries++; attempt(p + 1); } else reject(e);
      };
      server.once('error', onError);
      server.listen(p, '127.0.0.1', () => {
        server.removeListener('error', onError);
        state.port = server.address().port; // the real port (matters when asked for port 0)
        resolve(state.port);
      });
    };
    attempt(port);
  });
}

function openBrowser(url) {
  let cmd, args;
  if (process.platform === 'win32') { cmd = 'cmd.exe'; args = ['/c', 'start', '""', url]; }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
  else { cmd = 'xdg-open'; args = [url]; }
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch (e) { return false; }
}

async function startServer(result, { port = null, open = true, log = console.log, filePath = null, ai = null } = {}) {
  // filePath === false means "no file on disk to save next to" (the built-in demo)
  const { server, state } = createServer(result, { port: port || DEFAULT_PORT, filePath: filePath === false ? null : (filePath || result.sourcePath || null), ai });
  try { await listen(server, state, port || DEFAULT_PORT, port !== null); } catch (e) {
    if (e.code === 'EADDRINUSE') throw Object.assign(new Error(`Port ${port} is already in use. Try another with --port <number>.`), { friendly: true });
    throw e;
  }
  const url = `http://127.0.0.1:${state.port}/`;
  // three short plain lines: where it is, that it is private, how to stop
  const opened = open && openBrowser(url);
  log(opened ? `sheetxray opened ${url} in your browser, showing "${result.summary.file}".` : `Open ${url} in your browser to see "${result.summary.file}".`);
  log('Nothing leaves this computer, and your spreadsheet is never changed.');
  log('Press Ctrl+C here when you are done.');
  const stop = () => { server.close(); process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return { server, url, port: state.port };
}

module.exports = { createServer, startServer, listen, CSP, DEFAULT_PORT };
