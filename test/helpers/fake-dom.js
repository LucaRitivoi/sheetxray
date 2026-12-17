'use strict';
// A very small pretend browser, just enough to run the HUD's own rendering code in Node tests: elements, text nodes,
// simple selectors, events, and a switchable localStorage. Real-browser behaviour is checked separately by hand
// and with a headless Chrome run; this lets the tests look at what the HUD would put on the page.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

class TextNode {
  constructor(t) { this.data = String(t); this.nodeType = 3; this.parentNode = null; }
  get textContent() { return this.data; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

class El {
  constructor(tag, doc) {
    this.localName = tag; this.tagName = tag.toUpperCase(); this.nodeType = tag === '#fragment' ? 11 : 1; this.doc = doc;
    this.children = []; this.attrs = {}; this.listeners = {}; this.parentNode = null;
    this.style = { cssText: '', display: '' }; this.scrollTop = 0; this.offsetWidth = 300; this.offsetHeight = 100;
    this.disabled = false; this.checked = false; this.value = '';
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  get classes() { return (this.attrs.class || '').split(/\s+/).filter(Boolean); }
  get classList() { return { contains: (c) => this.classes.includes(c), toggle: (c, on) => { const s = new Set(this.classes); if (on === undefined ? !s.has(c) : on) s.add(c); else s.delete(c); this.attrs.class = [...s].join(' '); }, add: (c) => this.classList.toggle(c, true), remove: (c) => this.classList.toggle(c, false) }; }
  _adopt(k) {
    if (k.nodeType === 11) { for (const c of k.children.splice(0)) this._adopt(c); return; }
    if (k.parentNode) k.remove();
    k.parentNode = this; this.children.push(k);
  }
  append(...kids) { for (const k of kids) this._adopt(typeof k === 'object' && k !== null ? k : new TextNode(k)); }
  appendChild(k) { this._adopt(k); return k; }
  replaceChildren(...kids) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...kids); }
  get firstChild() { return this.children[0] || null; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parentNode = null; } return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of this.children) c.parentNode = null; this.children = [new TextNode(v)]; this.children[0].parentNode = this; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.doc.body; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatch(t, ev = {}) { for (const f of this.listeners[t] || []) f({ target: this, preventDefault() {}, stopPropagation() {}, ...ev }); }
  click() { this.dispatch('click'); }
  focus() { this.doc.activeElement = this; }
  getBoundingClientRect() { return { left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40 }; }
  matches(sel) {
    return sel.split(',').some((part) => {
      const m = /^\s*([a-z0-9]*)((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?\s*$/i.exec(part);
      if (!m) return false;
      if (m[1] && m[1].toLowerCase() !== this.localName) return false;
      for (const c of m[2].split('.').filter(Boolean)) if (!this.classes.includes(c)) return false;
      if (m[3] && !(m[3] in this.attrs && (m[4] === undefined || this.attrs[m[3]] === m[4]))) return false;
      return true;
    });
  }
  // supports comma lists and simple descendant chains such as ".modal button"
  matchesChain(sel) {
    const parts = sel.trim().split(/\s+/);
    if (!this.matches(parts[parts.length - 1])) return false;
    let n = this.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) { while (n && !(n.nodeType === 1 && n.matches(parts[i]))) n = n.parentNode; if (!n) return false; n = n.parentNode; }
    return true;
  }
  querySelectorAll(sel) { const alts = sel.split(','); const out = []; const walk = (n) => { for (const c of n.children || []) { if (c.nodeType === 1) { if (alts.some((a) => c.matchesChain(a))) out.push(c); walk(c); } } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  /** every element below this one (for "is there an <img> anywhere?" checks) */
  all() { const out = []; const walk = (n) => { for (const c of n.children || []) { if (c.nodeType === 1) { out.push(c); walk(c); } } }; walk(this); return out; }
}

function install({ storage = 'memory' } = {}) {
  const doc = { listeners: {} };
  doc.body = new El('body', doc); doc.activeElement = doc.body;
  doc.createElement = (t) => new El(t, doc); doc.createElementNS = (_ns, t) => new El(t, doc);
  doc.createTextNode = (t) => new TextNode(t); doc.createDocumentFragment = () => new El('#fragment', doc);
  doc.addEventListener = (t, f) => { (doc.listeners[t] = doc.listeners[t] || []).push(f); };
  doc.removeEventListener = (t, f) => { doc.listeners[t] = (doc.listeners[t] || []).filter((x) => x !== f); };
  doc.querySelector = (s) => doc.body.querySelector(s); doc.querySelectorAll = (s) => doc.body.querySelectorAll(s);
  globalThis.document = doc;
  globalThis.window = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  const mem = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() {
    if (storage === 'blocked') throw new Error('SecurityError: storage is blocked');
    return { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { if (storage === 'full') throw new Error('QuotaExceededError'); mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); } };
  } });
  return { doc, mem };
}

/** Copy the HUD's own scripts into a temp folder marked as ES modules, so Node can import them unchanged. */
function loadHud() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheetxray-hud-'));
  const src = path.join(__dirname, '..', '..', 'src', 'hud', 'js');
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  return { dir, imp: (name) => import(pathToFileURL(path.join(dir, name)).href), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

module.exports = { install, loadHud, El };
