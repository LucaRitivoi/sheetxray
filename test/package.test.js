'use strict';
// The published package: metadata is complete, everything in "files" exists, and the README has what it promises.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('package.json: has the fields npm and GitHub show', () => {
  assert.equal(pkg.name, 'sheetxray');
  assert.equal(pkg.license, 'MIT');
  assert.deepEqual(pkg.repository, { type: 'git', url: 'git+https://github.com/LucaRitivoi/sheetxray.git' });
  assert.equal(pkg.homepage, 'https://github.com/LucaRitivoi/sheetxray#readme');
  assert.deepEqual(pkg.bugs, { url: 'https://github.com/LucaRitivoi/sheetxray/issues' });
  assert.ok(pkg.description && pkg.author && pkg.keywords.length);
  assert.ok(pkg.engines && /20/.test(pkg.engines.node));
  assert.deepEqual(pkg.dependencies || {}, {}, 'zero runtime dependencies');
});

test('package.json: bin, main and every entry in "files" exist; tests and screenshots are not shipped', () => {
  assert.ok(fs.existsSync(path.join(ROOT, pkg.bin.sheetxray)), 'bin');
  assert.ok(fs.existsSync(path.join(ROOT, pkg.main)), 'main');
  assert.ok(Array.isArray(pkg.files) && pkg.files.length);
  for (const f of pkg.files) assert.ok(fs.existsSync(path.join(ROOT, f)), `files: ${f}`);
  for (const f of ['bin', 'src', 'README.md', 'LICENSE']) assert.ok(pkg.files.includes(f), f);
  for (const f of ['test', 'samples', 'docs']) assert.ok(!pkg.files.includes(f), f);
  assert.ok(fs.existsSync(path.join(ROOT, 'src', 'demo', 'demo-budget.xlsx')), 'the --demo workbook ships inside src');
  assert.ok(fs.existsSync(path.join(ROOT, 'src', 'hud', 'index.html')), 'the HUD ships inside src');
});

test('package.json: the bin file starts with a node shebang', () => {
  assert.match(fs.readFileSync(path.join(ROOT, pkg.bin.sheetxray), 'utf8'), /^#!\/usr\/bin\/env node/);
});

test('LICENSE and README exist, and the README has the quick start, the demo GIF placeholder and the privacy promise', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /MIT License/);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /npx sheetxray yourfile\.xlsx/);
  assert.match(readme, /npx sheetxray --demo/);
  assert.ok(readme.includes('<!-- TODO: replace with demo GIF -->'));
  assert.match(readme, /Demo GIF coming soon/);
  assert.match(readme, /Nothing leaves your computer/i);
  for (const m of readme.matchAll(/!\[[^\]]*\]\((docs\/screenshots\/[^)]+)\)/g)) assert.ok(fs.existsSync(path.join(ROOT, m[1])), `screenshot ${m[1]} exists`);
});
