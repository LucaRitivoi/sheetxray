# sheetxray

**An X-ray for spreadsheets.** Give it any `.xlsx` file and it opens a local, interactive map of how the
workbook works: where the inputs are, how the calculations flow, what each giant formula means in plain
English, and where the risky mistakes are hiding.

- **See the structure.** A map of every sheet and every block of formulas, with arrows showing what feeds what.
- **Read formulas in plain English.** `=SUM(E11:E19)` becomes "The total of Rent … Misc" with the real labels from your sheet.
- **Find the mistakes.** Copy-and-paste slips, totals that stop one row short, formulas overwritten with a typed number, errors, hardcoded numbers and more.
- **Fully local and read-only.** Your file is never changed and nothing leaves your computer.
- **No install, no dependencies.** One command, and sheetxray itself has zero runtime dependencies.

<!-- TODO: replace with demo GIF -->
> **Demo GIF coming soon.**

![The overview: health score and the most serious risks](docs/screenshots/overview.png)

## Quick start

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npx sheetxray yourfile.xlsx
```

Your browser opens with the map. No spreadsheet handy? Try the built-in demo, a small household budget with
deliberate mistakes:

```bash
npx sheetxray --demo
```

Put paths that contain spaces in quotes: `npx sheetxray "C:\My Files\budget 2026.xlsx"`.

## Commands

| Command | What it does |
|---|---|
| `sheetxray <file.xlsx>` | Analyse the file and open the interactive map in your browser. |
| `sheetxray scan <file.xlsx>` | Print a summary and the risk list in the terminal (no browser). |
| `sheetxray scan <file.xlsx> --json` | The same, as JSON, for scripts and CI. |
| `sheetxray report <file.xlsx> [-o name.html]` | Write one self-contained HTML report you can email or attach. |
| `sheetxray --demo` | Use the built-in demo workbook. Works on its own, and with `scan` and `report`. |
| `--ai` | Turn on optional AI explanations in the map (off by default, see [Privacy](#privacy)). |
| `--port <n>` | Port for the local map (default 4848). |
| `--no-open` | Start the map without opening a browser. |
| `-h`, `--help`, `-v`, `--version` | Help and version. |

**Exit codes for `scan`:** `0` no high-severity risks, `1` high-severity risks found, `2` the file could not be read.
That makes it usable as a check in CI: a workbook with a high risk fails the step.

You can also use it as a library:

```js
const { analyzeFile } = require('sheetxray');
const result = analyzeFile('budget.xlsx');
console.log(result.summary.risks); // { high: 0, medium: 1, low: 2, ... }
```

## What the map shows

**Sheet map and details.** Blocks are laid out roughly where they sit in the sheet and coloured by role
(input, calculation, result, unused). Click one to see what it reads and what reads it, with its formula in plain English.

![Sheet map with a block selected and its plain-English explanation](docs/screenshots/sheet-map.png)

**Grid.** The real sheet, colour-coded like an X-ray, with risk markers. Click any cell for its details.

![The grid view with the details panel](docs/screenshots/details-and-grid.png)

**Risks.** Every finding, worst first, with where it is, what is wrong and why it matters. Click one to jump to the cell.

![The risks panel](docs/screenshots/risks.png)

Also: a workbook map showing which sheets feed which, "highlight what this depends on / what depends on this"
tracing, and search by label, address, sheet, function name or value (press `/`).

## Risk checks

Each check has tests for both "flags it" and "leaves a correct sheet alone". A false alarm is treated as worse than a miss.

| Check | Severity |
|---|---|
| Error values in results (`#REF!`, `#DIV/0!`, `#N/A`, `#VALUE!`, ...) and `#REF!` inside formulas | High |
| Circular references | High |
| Inconsistent formula: one cell differs from its neighbours (the classic copy-paste mistake) | High |
| Total misses rows: a `SUM`/`AVERAGE` range that stops just short of adjacent numbers | High |
| A formula that was overwritten with a typed number in the middle of a block of formulas | High |
| Hardcoded numbers inside formulas (`=B5*1.07`); obvious ones like 0, 1, 100, 12 months or 24 hours are ignored | Medium |
| Formulas that read empty cells | Medium |
| Links to other workbooks (external references) | Medium |
| Numbers stored as text that formulas read | Medium |
| Hidden or very hidden sheets, rows or columns that contain formulas or inputs | Low |
| Volatile functions (`INDIRECT`, `OFFSET`, `NOW`, `TODAY`, `RAND`) | Low |
| Very long or deeply nested formulas | Low |
| Inputs that nothing reads | Low |
| Formulas sheetxray could not read (shown as-is, never guessed) | Low |

The **health score** (0 to 100) is a rough summary of the above. Do not treat it as a grade.

## Privacy

**Nothing leaves your computer.**

- The map is served by a small local server bound to `127.0.0.1` only. It checks the `Host` header and requires a custom header on every POST, so other websites cannot talk to it.
- Your spreadsheet is opened read-only and is never modified. If Excel has it locked, sheetxray reads a temporary copy.
- No telemetry, no analytics, no update checks, no network calls.
- sheetxray never runs macros or anything else inside the file.
- The only file it can write is `<yourfile>.sheetxray.json` (remembered dismissed risks), and only if you tick the box that asks for it. `report` writes the HTML file you asked for.

**Optional AI explanations are off by default.** Start with `--ai` and a "Explain with AI..." button appears
on formulas. Clicking it does not send anything: it shows you the exact text that would be sent (the one
formula, its labels, and the values of the cells it directly reads, nothing else from your workbook) and
asks first. Only when you click **Send** is that text sent, to the `claude` command on your computer if you have
it, or to the Anthropic API if `ANTHROPIC_API_KEY` is set. The answer is labelled "AI can be wrong". Without
`--ai`, the feature does not exist in the page and the server refuses its endpoints.

## Security notes

A spreadsheet is untrusted input, so sheetxray treats it that way.

- The `.xlsx` is read with Node's built-in `zlib` and a small hand-written XML reader. XML entities and DTDs are never expanded, and external entities are never fetched.
- Zip-bomb protection: caps on the size of each part, the total uncompressed size, the compression ratio and the number of entries.
- All cell text is escaped in the map and in reports. The map is built without `innerHTML`, has no inline scripts or styles, and is served under a strict Content-Security-Policy. The HTML report contains no scripts at all.

## FAQ

**Which files work?** `.xlsx` and `.xlsm` (macros are ignored, never run). Old binary `.xls` files are not supported: in Excel use File, Save As, Excel Workbook (`.xlsx`). It would mean writing a second, very different reader, and `.xlsx` is what almost everyone uses today.

**I use Google Sheets.** Choose File, Download, Microsoft Excel (`.xlsx`), then run sheetxray on the download.

**Does it change my file?** No. It only reads.

**Does it recalculate?** No. It shows the values Excel saved in the file. If a file was never opened and saved by a spreadsheet program, some cells may have no saved value.

**The file is open in Excel. Will it work?** Yes. If Excel has it locked, sheetxray reads a temporary copy. If you pick the small `~# sheetxray

**An X-ray for spreadsheets.** Give it any `.xlsx` file and it opens a local, interactive map of how the
workbook works: where the inputs are, how the calculations flow, what each giant formula means in plain
English, and where the risky mistakes are hiding.

- **See the structure.** A map of every sheet and every block of formulas, with arrows showing what feeds what.
- **Read formulas in plain English.** `=SUM(E11:E19)` becomes "The total of Rent … Misc" with the real labels from your sheet.
- **Find the mistakes.** Copy-and-paste slips, totals that stop one row short, formulas overwritten with a typed number, errors, hardcoded numbers and more.
- **Fully local and read-only.** Your file is never changed and nothing leaves your computer.
- **No install, no dependencies.** One command, and sheetxray itself has zero runtime dependencies.

<!-- TODO: replace with demo GIF -->
> **Demo GIF coming soon.**

![The overview: health score and the most serious risks](docs/screenshots/overview.png)

## Quick start

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npx sheetxray yourfile.xlsx
```

Your browser opens with the map. No spreadsheet handy? Try the built-in demo, a small household budget with
deliberate mistakes:

```bash
npx sheetxray --demo
```

Put paths that contain spaces in quotes: `npx sheetxray "C:\My Files\budget 2026.xlsx"`.

## Commands

| Command | What it does |
|---|---|
| `sheetxray <file.xlsx>` | Analyse the file and open the interactive map in your browser. |
| `sheetxray scan <file.xlsx>` | Print a summary and the risk list in the terminal (no browser). |
| `sheetxray scan <file.xlsx> --json` | The same, as JSON, for scripts and CI. |
| `sheetxray report <file.xlsx> [-o name.html]` | Write one self-contained HTML report you can email or attach. |
| `sheetxray --demo` | Use the built-in demo workbook. Works on its own, and with `scan` and `report`. |
| `--ai` | Turn on optional AI explanations in the map (off by default, see [Privacy](#privacy)). |
| `--port <n>` | Port for the local map (default 4848). |
| `--no-open` | Start the map without opening a browser. |
| `-h`, `--help`, `-v`, `--version` | Help and version. |

**Exit codes for `scan`:** `0` no high-severity risks, `1` high-severity risks found, `2` the file could not be read.
That makes it usable as a check in CI: a workbook with a high risk fails the step.

You can also use it as a library:

```js
const { analyzeFile } = require('sheetxray');
const result = analyzeFile('budget.xlsx');
console.log(result.summary.risks); // { high: 0, medium: 1, low: 2, ... }
```

## What the map shows

**Sheet map and details.** Blocks are laid out roughly where they sit in the sheet and coloured by role
(input, calculation, result, unused). Click one to see what it reads and what reads it, with its formula in plain English.

![Sheet map with a block selected and its plain-English explanation](docs/screenshots/sheet-map.png)

**Grid.** The real sheet, colour-coded like an X-ray, with risk markers. Click any cell for its details.

![The grid view with the details panel](docs/screenshots/details-and-grid.png)

**Risks.** Every finding, worst first, with where it is, what is wrong and why it matters. Click one to jump to the cell.

![The risks panel](docs/screenshots/risks.png)

Also: a workbook map showing which sheets feed which, "highlight what this depends on / what depends on this"
tracing, and search by label, address, sheet, function name or value (press `/`).

## Risk checks

Each check has tests for both "flags it" and "leaves a correct sheet alone". A false alarm is treated as worse than a miss.

| Check | Severity |
|---|---|
| Error values in results (`#REF!`, `#DIV/0!`, `#N/A`, `#VALUE!`, ...) and `#REF!` inside formulas | High |
| Circular references | High |
| Inconsistent formula: one cell differs from its neighbours (the classic copy-paste mistake) | High |
| Total misses rows: a `SUM`/`AVERAGE` range that stops just short of adjacent numbers | High |
| A formula that was overwritten with a typed number in the middle of a block of formulas | High |
| Hardcoded numbers inside formulas (`=B5*1.07`); obvious ones like 0, 1, 100, 12 months or 24 hours are ignored | Medium |
| Formulas that read empty cells | Medium |
| Links to other workbooks (external references) | Medium |
| Numbers stored as text that formulas read | Medium |
| Hidden or very hidden sheets, rows or columns that contain formulas or inputs | Low |
| Volatile functions (`INDIRECT`, `OFFSET`, `NOW`, `TODAY`, `RAND`) | Low |
| Very long or deeply nested formulas | Low |
| Inputs that nothing reads | Low |
| Formulas sheetxray could not read (shown as-is, never guessed) | Low |

The **health score** (0 to 100) is a rough summary of the above. Do not treat it as a grade.

## Privacy

**Nothing leaves your computer.**

- The map is served by a small local server bound to `127.0.0.1` only. It checks the `Host` header and requires a custom header on every POST, so other websites cannot talk to it.
- Your spreadsheet is opened read-only and is never modified. If Excel has it locked, sheetxray reads a temporary copy.
- No telemetry, no analytics, no update checks, no network calls.
- sheetxray never runs macros or anything else inside the file.
- The only file it can write is `<yourfile>.sheetxray.json` (remembered dismissed risks), and only if you tick the box that asks for it. `report` writes the HTML file you asked for.

**Optional AI explanations are off by default.** Start with `--ai` and a "Explain with AI..." button appears
on formulas. Clicking it does not send anything: it shows you the exact text that would be sent (the one
formula, its labels, and the values of the cells it directly reads, nothing else from your workbook) and
asks first. Only when you click **Send** is that text sent, to the `claude` command on your computer if you have
it, or to the Anthropic API if `ANTHROPIC_API_KEY` is set. The answer is labelled "AI can be wrong". Without
`--ai`, the feature does not exist in the page and the server refuses its endpoints.

## Security notes

A spreadsheet is untrusted input, so sheetxray treats it that way.

- The `.xlsx` is read with Node's built-in `zlib` and a small hand-written XML reader. XML entities and DTDs are never expanded, and external entities are never fetched.
- Zip-bomb protection: caps on the size of each part, the total uncompressed size, the compression ratio and the number of entries.
- All cell text is escaped in the map and in reports. The map is built without `innerHTML`, has no inline scripts or styles, and is served under a strict Content-Security-Policy. The HTML report contains no scripts at all.

## FAQ

**Which files work?** `.xlsx` and `.xlsm` (macros are ignored, never run). Old binary `.xls` files are not supported: in Excel use File, Save As, Excel Workbook (`.xlsx`). It would mean writing a second, very different reader, and `.xlsx` is what almost everyone uses today.

**I use Google Sheets.** Choose File, Download, Microsoft Excel (`.xlsx`), then run sheetxray on the download.

**Does it change my file?** No. It only reads.

**Does it recalculate?** No. It shows the values Excel saved in the file. If a file was never opened and saved by a spreadsheet program, some cells may have no saved value.

**The file is open in Excel. Will it work?** Yes. If Excel has it locked, sheetxray reads a temporary copy.  lock file Excel creates by mistake, it tells you to pick the real file.

**How big a file can it handle?** Large workbooks are fine. The test suite includes a generated workbook with 200,000 formulas that is analysed in a few seconds. The map and grid draw only what you can see.

**How accurate are the checks?** They are rule-based, and each rule is deliberately conservative. A finding means "worth a look", not "definitely wrong": a block that looks inconsistent might be intentional. Missed problems are more likely than false alarms.

**How do I dismiss a risk I already know about?** Click "Dismiss: I know about this" on the risk. It stops counting toward the health score. It is remembered for the session; tick the box in the Risks tab if you want it saved next to the file.

**Where can I see formulas in plain English without a browser?** `sheetxray report file.xlsx` writes a single HTML file with every risk and a walk-through of each sheet.

## Contributing

Issues and pull requests are welcome. Run the tests with `npm test`, and run it from source with
`node bin/sheetxray.js <file.xlsx>`. Test workbooks are built in memory by a tiny xlsx writer in `test/helpers/`,
so tests never depend on files outside the repo. A new risk check needs tests for both "flags it" and "does not flag a
correct sheet". Please do not commit real spreadsheets.

## License

[MIT](LICENSE)
