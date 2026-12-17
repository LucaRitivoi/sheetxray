'use strict';
// Zip reader and XML reader: correct on normal input, safe on hostile input.

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { readZip, ZipError } = require('../src/zip');
const { parseXml, decodeEntities } = require('../src/xml');
const { zipFiles, buildXlsx } = require('./helpers/xlsx');
const { loadWorkbook } = require('../src/workbook');

test('zip: reads stored and deflated entries, case-insensitively', () => {
  const z = readZip(zipFiles({ 'a.txt': 'hello', 'dir/b.txt': 'x'.repeat(5000) }));
  assert.equal(z.text('a.txt'), 'hello');
  assert.equal(z.text('dir/b.txt').length, 5000);
  assert.equal(z.text('DIR/B.TXT').length, 5000);
  assert.equal(z.read('missing'), null);
  assert.deepEqual(z.names().sort(), ['a.txt', 'dir/b.txt']);
  const stored = readZip(zipFiles({ 's.txt': 'stored' }, { store: true }));
  assert.equal(stored.text('s.txt'), 'stored');
});
test('zip: not a zip / truncated / damaged directory give friendly errors', () => {
  assert.throws(() => readZip(Buffer.from('this is just text, not a zip file at all')), ZipError);
  const good = zipFiles({ 'a.txt': 'hello' });
  assert.throws(() => readZip(good.subarray(0, good.length - 10)), ZipError);
  assert.throws(() => readZip(Buffer.alloc(0)), ZipError);
});
test('zip: an entry bigger than the cap is refused (zip-bomb protection)', () => {
  const z = readZip(zipFiles({ 'big.xml': 'a'.repeat(100000) }), { maxEntryBytes: 50000 });
  assert.throws(() => z.read('big.xml'), /too large/);
});
test('zip: an absurd compression ratio is refused', () => {
  const z = readZip(zipFiles({ 'bomb.xml': Buffer.alloc(2 * 1024 * 1024, 0x61) }), { ratioFloorBytes: 1024, maxRatio: 100 });
  assert.throws(() => z.read('bomb.xml'), /zip bomb/);
});
test('zip: the total across entries is capped', () => {
  const z = readZip(zipFiles({ 'a.xml': 'a'.repeat(1000), 'b.xml': 'b'.repeat(1000) }), { maxTotalBytes: 1500 });
  assert.ok(z.read('a.xml'));
  assert.throws(() => z.read('b.xml'), /1 GB/);
});
test('zip: an entry that lies about its size cannot inflate past what it declared', () => {
  const buf = Buffer.from(zipFiles({ 'liar.xml': 'z'.repeat(200000) }));
  // central directory + local header both say the file is tiny
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  buf.writeUInt32LE(100, cd + 24);
  const z = readZip(buf);
  assert.throws(() => z.read('liar.xml'), ZipError);
});
test('zip: encrypted entries are refused with a clear message', () => {
  const buf = Buffer.from(zipFiles({ 'a.xml': 'secret' }));
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  buf.writeUInt16LE(buf.readUInt16LE(cd + 8) | 1, cd + 8);
  assert.throws(() => readZip(buf).read('a.xml'), /password/);
});
test('zip: unsupported compression method is refused', () => {
  const buf = Buffer.from(zipFiles({ 'a.xml': 'abc' }));
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  buf.writeUInt16LE(14, cd + 10);
  assert.throws(() => readZip(buf).read('a.xml'), /unsupported compression/);
});

test('xml: events, attributes, entities, self-closing tags, namespaces', () => {
  const ev = [];
  parseXml('<?xml version="1.0"?><x:root a="1&amp;2" b=\'q\'><c/><d>t&lt;e&#65;&#x42;</d></x:root>', {
    open: (n, a, sc) => ev.push(['open', n, JSON.stringify(a), sc]),
    close: (n) => ev.push(['close', n]),
    text: (t) => ev.push(['text', t]),
  });
  assert.deepEqual(ev, [
    ['open', 'root', '{"a":"1&2","b":"q"}', false], ['open', 'c', '{}', true], ['close', 'c'],
    ['open', 'd', '{}', false], ['text', 't<eAB'], ['close', 'd'], ['close', 'root'],
  ]);
});
test('xml: comments and CDATA are handled', () => {
  const text = [];
  parseXml('<a><!-- <b>ignored</b> --><![CDATA[<raw & text>]]></a>', { text: (t) => text.push(t) });
  assert.deepEqual(text, ['<raw & text>']);
});
test('xml: DOCTYPE with entity definitions is skipped and custom entities are NEVER expanded', () => {
  const bomb = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><root>&lol3;</root>';
  const text = [];
  parseXml(bomb, { text: (t) => text.push(t) });
  assert.deepEqual(text, ['&lol3;']);
  assert.equal(decodeEntities('&xxe;'), '&xxe;');
});
test('xml: an external entity (XXE) is not fetched or expanded', () => {
  const xxe = '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><r>&x;</r>';
  const text = [];
  parseXml(xxe, { text: (t) => text.push(t) });
  assert.deepEqual(text, ['&x;']);
});
test('xml: out-of-range numeric character references do not crash', () => {
  assert.equal(decodeEntities('&#xFFFFFFF;&#55296;'), '\ufffd\ufffd');
});
test('xml: truncated documents do not hang or throw', () => {
  parseXml('<a><b attr="oops', { open() {}, close() {}, text() {} });
  parseXml('<a><', {});
  parseXml('<!DOCTYPE', {});
});

test('workbook: a workbook with an entity-bomb DOCTYPE loads quickly and the text stays literal', () => {
  const xlsx = buildXlsx({
    sheets: [{ name: 'S', cells: { A1: 'plain' } }],
    extraFiles: {
      'xl/sharedStrings.xml': '<?xml version="1.0"?><!DOCTYPE s [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>&c;</t></si></sst>',
    },
  });
  const t = Date.now();
  const wb = loadWorkbook(xlsx);
  assert.ok(Date.now() - t < 1000);
  assert.equal(wb.sheets[0].get(1, 1).v, '&c;');
});
test('workbook: cell text containing <script> is kept as plain data', () => {
  const wb = loadWorkbook(buildXlsx({ sheets: [{ name: '<img src=x onerror=alert(1)>', cells: { A1: '<script>alert("hi")</script>' } }] }));
  assert.equal(wb.sheets[0].get(1, 1).v, '<script>alert("hi")</script>');
  assert.equal(wb.sheets[0].name, '<img src=x onerror=alert(1)>');
});
