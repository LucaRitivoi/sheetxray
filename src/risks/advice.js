'use strict';
// Plain-English guidance that goes with every risk: what the three severity levels mean, how the health score is
// worked out, and a "what to check" sentence per kind of risk. Shared by the map, the report and the terminal output,
// so they all say the same thing. No jargon: these are read by people who may never have heard of a "dependency".

const SEVERITY = {
  high: 'High: the numbers are probably wrong.',
  medium: 'Medium: worth a look; the numbers may be off or fragile.',
  low: 'Low: good to know; usually not a mistake.',
};

// the numbers here mirror healthScore() in analyze-file.js and healthOf() in hud-data.js
const HEALTH_LINE = '100 means no problems were found. Each High risk takes off 15 points, each Medium 5 and each Low 1 (with a cap for each level), so the score drops as problems pile up.';

const ADVICE = {
  'circular-reference': 'Click each cell listed and find the one that reads a result that depends on itself. Break the loop by making one of them read a typed number instead.',
  'complex-formula': 'Read the plain-English version. If you cannot follow it, split the formula into smaller steps in helper cells.',
  'empty-cell-read': 'Look at the empty cell the formula reads. Was an input moved or never filled in? Type the value there, or point the formula at the right cell.',
  'error-value': 'Click the cell and follow "Where its numbers come from" back to the first cell that shows an error. Fix that one and the rest usually clear up.',
  'external-link': 'Check that the other file still exists where Excel expects it. If you no longer need the link, replace it with plain values (in Excel: Data, Edit Links, Break Link).',
  'hardcoded-number': 'Put the typed number in its own labelled cell (for example "Tax rate") and point the formula at that cell, so there is one place to change it.',
  'hidden-column': 'Unhide it (select the columns around it, right-click, Unhide) and check that the numbers in it are still wanted.',
  'hidden-row': 'Unhide it (select the rows around it, right-click, Unhide) and check that the numbers in it are still wanted.',
  'inconsistent-formula': 'Compare this cell with its neighbours. If the difference is not deliberate, copy a neighbour\'s formula over it.',
  'number-as-text': 'Retype the number, or convert the cells to numbers (Excel offers this from the small green triangle). Then check the totals again.',
  'overwritten-formula': 'If the typed number was a mistake, copy the formula from a neighbouring cell back over it. If it is deliberate, add a note saying why.',
  'ref-in-formula': 'Open the formula and find the #REF! part. Point it at the right cell again, or press Undo if you just deleted something.',
  'total-misses-rows': 'Extend the range so it includes the neighbouring numbers, or confirm on purpose that they should be left out.',
  'unreadable-formula': 'Nothing is wrong in your workbook. sheetxray just cannot draw arrows for this formula yet. You can report it on GitHub so it gets supported.',
  'unused-input': 'Decide whether the input is a leftover you can delete, or whether a formula should be using it but has the number typed in instead.',
  'volatile-function': 'Fine in a small file. If the workbook feels slow, replace INDIRECT or OFFSET with direct references, and avoid NOW, TODAY and RAND inside big calculations.',
};

const adviceFor = (check) => ADVICE[check] || 'Click the cell and read the explanation next to it.';

module.exports = { SEVERITY, HEALTH_LINE, ADVICE, adviceFor };
