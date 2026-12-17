'use strict';
// What `require('sheetxray')` gives you: read a workbook and get back its map and risk list, as plain objects.
// (The command line and the interactive map are built on exactly this.)

const { analyzeFile, analyzeBuffer, FriendlyError } = require('./analyze-file');
const { toJson } = require('./scan');
const { version } = require('../package.json');

module.exports = { analyzeFile, analyzeBuffer, FriendlyError, toJson, version };
