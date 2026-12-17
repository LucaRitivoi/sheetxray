#!/usr/bin/env node
'use strict';
// Entry point for the "sheetxray" command.
require('../src/cli').main(process.argv.slice(2)).then((code) => {
  if (typeof code === 'number') process.exitCode = code; // null means "a server is running, keep going"
}, (err) => {
  console.error('sheetxray crashed: ' + (err && err.stack ? err.stack : err));
  process.exitCode = 2;
});
