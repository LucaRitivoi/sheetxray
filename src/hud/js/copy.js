// Every piece of plain-English text the HUD shows to explain itself: the welcome, the tour, the help, the tips under
// each view, the map key and the empty states. Kept in one place so the wording can be reviewed (and tested for jargon)
// in one go. Written for someone who has never seen the tool and may not know what a "dependency" is.

export const WELCOME = {
  title: 'Welcome to sheetxray',
  lead: 'I read your spreadsheet and drew a map of how it works. Nothing left your computer.',
  things: [
    ['See the problems found', 'Mistakes that can make numbers wrong, worst first. Each one says why it matters and what to check.'],
    ['Click any cell to get its formula explained', 'In plain English, with where its numbers come from and what uses them.'],
    ['Explore the map', 'See how the sheets and calculations connect, and follow a number from start to finish.'],
  ],
};

export const TOUR = [
  { target: '.health', title: 'Your health score', view: null, sideTab: 'detail', text: 'This number out of 100 sums up what I found: 100 means no problems, and each risk takes points off. Click it any time to see how it is worked out.' },
  { target: '.side .tab2:nth-child(2)', title: 'The risk list', view: 'overview', sideTab: 'risks', text: 'These are the places where your numbers may be wrong, worst first. Press "Show me" on any of them to jump straight to the cell.' },
  { target: '.gridwrap', title: 'The grid', view: 'grid', sideTab: 'detail', text: 'This is your sheet as Excel last saved it. Click any cell: the panel on the right explains its formula in plain English and shows where its numbers come from.' },
  { target: '.canvaswrap', title: 'The sheet map', view: 'sheet', sideTab: 'detail', text: 'Each box is a group of cells that calculate the same way. Arrows show what feeds what. Click a box to see its cells.' },
  { target: '.search', title: 'Search', view: null, sideTab: 'detail', text: 'Type a cell like B14, a label like Rent, a function like SUM, or any value, and jump straight to it. Press / to start typing from anywhere.' },
  { target: '.help-btn', title: 'Help is always here', view: null, sideTab: 'detail', text: 'Press this button (or the ? key) to see this tour again, the keyboard shortcuts, and answers to common questions.' },
];

export const SHORTCUTS = [
  ['/', 'Search'],
  ['Arrow keys', 'Move between cells in the Grid. Pan around in the Sheet map.'],
  ['n and p', 'Next and previous box in the Sheet map'],
  ['+ and -', 'Zoom the Sheet map in and out'],
  ['0', 'Fit the whole Sheet map on screen'],
  ['Esc', 'Close a popup, or clear what is selected'],
  ['?', 'Open this help'],
];

export const FAQ = [
  ['What is this?', 'sheetxray reads your Excel file and shows how it works: where the typed-in numbers are, how calculations pass from one cell to the next, what each formula means in plain English, and where mistakes may be hiding.'],
  ['Is my file safe?', 'Yes. sheetxray only reads your file and never changes it. Everything happens on your computer and nothing is sent anywhere. (There is an optional AI explanation feature. It is off unless you started sheetxray with --ai, and it always shows you exactly what would be sent before anything leaves.)'],
  ['Why is something marked as a risk?', 'A risk is a spot where numbers often go wrong, such as a formula that differs from its neighbours, or a total that stops one row short. It is a prompt to take a look, not proof of a mistake. If it is deliberate, press Dismiss.'],
  ['How do I fix it?', 'sheetxray never edits your file. Each risk says what to check. Fix it in Excel, save, then run sheetxray again to confirm the problem is gone.'],
  ['What do the colours and shapes mean?', 'Look at the key in the corner of the Grid and the Sheet map. Dashed boxes are typed-in numbers, solid blue boxes are calculations, green boxes are final results.'],
  ['Why do the numbers differ from Excel?', 'sheetxray shows the values Excel last saved in the file. It never recalculates anything.'],
];

export const TAB_TITLES = {
  overview: 'The summary: what was found and where to start',
  wbmap: 'How the sheets (tabs) connect to each other',
  sheet: 'The calculations on one sheet, drawn as connected boxes',
  grid: 'Your sheet as a normal grid of cells',
};

// the one-line tip shown under the tabs for each view: what it is for and what to do in it
export const VIEW_NOTES = {
  overview: 'Start here. This sums up what sheetxray found. Click a problem to jump to it, or click a sheet to see how it works.',
  wbmap: 'Each panel is one sheet (one tab in Excel). An arrow means numbers on one sheet are used by calculations on another. Click a sheet to open it.',
  sheet: 'Each box is a group of cells that calculate the same way. Arrows show what feeds what. Click a box to see its cells.',
  grid: 'This is your sheet as Excel last saved it. Click any cell to see where its number comes from.',
};

export const LEGEND = [
  ['input', 'Typed in by a person (an input)'],
  ['calc', 'A calculation that other cells use'],
  ['output', 'A final result: nothing else uses it'],
  ['unused', 'A typed number nothing uses (maybe a leftover)'],
  ['risk', 'Possible problem: red is high, orange medium, blue low'],
  ['xsheet', 'Purple tab on the side: connects to another sheet'],
];

export const HEALTH = {
  title: 'Health score',
  line: '100 means no problems were found. Each High risk takes off 15 points, each Medium 5 and each Low 1 (with a limit for each level), so the score drops as problems pile up. It is a rough guide, not a grade.',
  levels: [
    ['high', 'High: the numbers are probably wrong.'],
    ['medium', 'Medium: worth a look; the numbers may be off or fragile.'],
    ['low', 'Low: good to know; usually not a mistake.'],
  ],
};

export const EMPTY = {
  noSelection: 'Click any cell or box to see where its number comes from.',
  noSelectionGrid: 'Click any cell in the grid to see where its number comes from.',
  noRisks: "No problems found. That doesn't prove the file is perfect, but the usual mistakes aren't here.",
  allDismissed: 'Everything left has been dismissed. You can bring any of them back below.',
  noSearch: 'No matches. Try a cell like B14, a sheet name, a label like Rent, a function like SUM, or a number.',
  nothingReads: 'Nothing: no other formula uses this.',
  readsNothing: 'Nothing: this is typed in, so it does not use other cells.',
  emptySheetMap: 'This sheet has no formulas, and nothing on it feeds a formula, so there is nothing to draw. Open the Grid to see its values.',
};

// how many points each severity takes off (kept in step with healthOf() in hud-data.js; a test checks they agree)
export function healthBreakdown({ high = 0, medium = 0, low = 0 }) {
  const lost = { high: Math.min(60, 15 * high), medium: Math.min(25, 5 * medium), low: Math.min(10, low) };
  return { lost, score: Math.max(0, 100 - lost.high - lost.medium - lost.low) };
}
