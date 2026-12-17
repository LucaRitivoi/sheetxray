'use strict';
// Tiny, fast, streaming XML reader. No DOM is built; the caller gets open/close/text events.
// Safety: DOCTYPE/DTD blocks are skipped and never interpreted, and only the five built-in
// entities plus numeric character references are decoded. Custom entities stay as literal text.

function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (m, e) => {
    switch (e) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (!(code >= 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
        return String.fromCodePoint(code);
      }
    }
  });
}

// OOXML escapes control characters in text as _xHHHH_ (e.g. _x000D_).
function decodeOoxmlEscapes(s) {
  if (s.indexOf('_x') < 0) return s;
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
}

function localName(n) {
  const i = n.indexOf(':');
  return i < 0 ? n : n.slice(i + 1);
}

/**
 * parseXml(str, { open(name, attrs, selfClosing), close(name), text(str) })
 * Names are local names (namespace prefixes stripped). Attribute values are entity-decoded.
 */
function parseXml(xml, h) {
  const n = xml.length;
  let i = 0;
  const open = h.open, close = h.close, text = h.text;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { if (text && i < n) emitText(xml.slice(i)); break; }
    if (lt > i && text) emitText(xml.slice(i, lt));
    const c = xml.charCodeAt(lt + 1);
    if (c === 33) { // <!
      if (xml.startsWith('<!--', lt)) {
        const e = xml.indexOf('-->', lt + 4);
        i = e < 0 ? n : e + 3;
      } else if (xml.startsWith('<![CDATA[', lt)) {
        const e = xml.indexOf(']]>', lt + 9);
        const raw = xml.slice(lt + 9, e < 0 ? n : e);
        if (text) text(raw, true);
        i = e < 0 ? n : e + 3;
      } else {
        // DOCTYPE (possibly with an internal subset in [...]): skip it entirely, never interpret it.
        let depth = 0, j = lt + 2;
        for (; j < n; j++) {
          const ch = xml.charCodeAt(j);
          if (ch === 91) depth++;
          else if (ch === 93) depth--;
          else if (ch === 62 && depth <= 0) break;
        }
        i = j + 1;
      }
      continue;
    }
    if (c === 63) { // <? ... ?>
      const e = xml.indexOf('?>', lt + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === 47) { // </name>
      const e = xml.indexOf('>', lt + 2);
      if (e < 0) break;
      if (close) close(localName(xml.slice(lt + 2, e).trim()));
      i = e + 1;
      continue;
    }
    // <name attr="v" ...> or <name .../>
    let j = lt + 1;
    while (j < n) {
      const ch = xml.charCodeAt(j);
      if (ch === 32 || ch === 62 || ch === 47 || ch === 9 || ch === 10 || ch === 13) break;
      j++;
    }
    const name = localName(xml.slice(lt + 1, j));
    const attrs = {};
    let selfClosing = false;
    while (j < n) {
      let ch = xml.charCodeAt(j);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) { j++; continue; }
      if (ch === 62) { j++; break; }
      if (ch === 47) { selfClosing = true; j++; continue; }
      const ns = j;
      while (j < n) {
        ch = xml.charCodeAt(j);
        if (ch === 61 || ch === 32 || ch === 62 || ch === 47 || ch === 9 || ch === 10 || ch === 13) break;
        j++;
      }
      const an = xml.slice(ns, j);
      while (j < n && (xml.charCodeAt(j) === 32 || xml.charCodeAt(j) === 61)) j++;
      const q = xml.charCodeAt(j);
      if (q === 34 || q === 39) {
        const e = xml.indexOf(q === 34 ? '"' : "'", j + 1);
        if (e < 0) { j = n; break; }
        attrs[localName(an)] = decodeEntities(xml.slice(j + 1, e));
        j = e + 1;
      } else if (an) attrs[localName(an)] = '';
    }
    if (open) open(name, attrs, selfClosing);
    if (selfClosing && close) close(name);
    i = j;
  }
  function emitText(t) { text(decodeEntities(t), false); }
}

module.exports = { parseXml, decodeEntities, decodeOoxmlEscapes };
