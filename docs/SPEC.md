# sheetxray: spec (v0.1)

> See inside any spreadsheet.

## The pitch
You inherited a spreadsheet: a budget, a financial model, a grade book, a research dataset.
It has twelve sheets and formulas three lines long, and you have no idea how it works or whether
it's right. Excel's own tools trace one cell at a time. sheetxray reads the whole workbook and shows you:

1. **The map:** inputs → calculations → outputs, sheet by sheet, as an interactive diagram.
2. **Every formula explained:** pretty-printed, with cell references replaced by their labels
   ("Total Revenue" instead of `'Q1 Data'!$B$14`), plus a plain-English sentence.
3. **The risks:** hardcoded numbers buried in formulas, a formula that doesn't match its
   neighbours, totals that miss rows, broken references, circular logic, links to other files.

```bash
npx sheetxray budget.xlsx
```

It's free, open source, and fully local: financial files never leave your computer.

## CLI
| Command | What it does |
|---|---|
| `sheetxray <file.xlsx>` | Analyse the file and open the interactive map in the browser |
| `sheetxray scan <file.xlsx>` | Print a summary and the risk list in the terminal (no browser) |
| `sheetxray scan <file> --json` | Machine-readable output (for scripts and CI) |
| `sheetxray report <file> [-o report.html]` | Write one self-contained HTML report you can email to someone (milestone 3) |
| `sheetxray --demo` | Open a built-in demo workbook full of deliberate mistakes (milestone 3) |

Options: `--port <n>` (default 4848), `--no-open`, `-h`, `-v`.
Exit code for `scan`: 0 = no high-severity risks, 1 = high-severity risks found, 2 = couldn't read the file.

Supported: `.xlsx` and `.xlsm` (macros are never run, just ignored). Not in v0.1: old binary `.xls`,
`.ods`, `.xlsb`. Google Sheets users: File → Download → .xlsx. Show a friendly message for unsupported types.

## Reading the file (the engine)
- **Zip:** read the central directory and inflate only the entries needed. Cap total uncompressed size
  (e.g. 1 GB) and the ratio per entry (zip-bomb protection).
- **XML:** a small streaming reader. Sheets can be huge, so don't build a full DOM for them.
- **Workbook parts to read:**
  - `workbook.xml`: sheet names, order, **hidden / very hidden** state, defined names (global and sheet-scoped)
  - `sharedStrings.xml` (rich text too), `styles.xml` (only enough to tell dates and percentages apart)
  - each `sheetN.xml`: values, formulas, cached results
  - tables (`tables/tableN.xml`), for structured references like `Table1[Amount]`
  - `externalLinks/`: references to other workbooks
- **Formulas, the gotchas:**
  - **Shared formulas:** `<f t="shared" ref="B2:B100" si="0">…</f>`, where the other cells only
    say `<f t="shared" si="0"/>`. Expand each one by shifting its relative references. Getting this
    wrong breaks everything, so test it heavily.
  - Array formulas (`t="array"`), dynamic-array spills, and `_xlfn.` / `_xlws.` prefixes (strip them for display).
  - References: `A1`, `$A$1`, `A1:B9`, whole columns/rows (`A:A`, `3:3`), `'Sheet name'!A1`,
    3D references (`Sheet1:Sheet3!A1`), defined names, structured table references, `#REF!`.
  - The cached value of every formula is in the file. Use it (sheetxray never recalculates).

## Formula parser
Tokenizer, then parser, then an AST: operators with Excel precedence, functions, references,
ranges, names, strings, numbers, booleans, errors, arrays `{1,2;3,4}`, `%`, unary minus, the `@` operator.
- **Pretty-printer:** indents nested functions like code, with coloured references.
- **Plain-English explainer** (deterministic, no AI): templates for the ~80 most common functions
  (SUM, IF, VLOOKUP, XLOOKUP, INDEX/MATCH, SUMIFS, IFERROR, ROUND, etc.), composed from the AST.
  For example: "If **Units Sold** is more than 100, **Price** × 0.9, otherwise **Price**."
  Unknown functions fall back to "uses FUNCTIONNAME(…)".

## Labels (makes everything readable)
Infer a human name for each cell or block from the sheet itself: the text to the left in the same
row, and the header above in the same column. Combine them ("Revenue · Q1"). Use defined names when
they exist. Keep this conservative: show the raw address when no label is clearly found.
Everywhere sheetxray shows a reference, it shows the label first and the address second.

## The dependency graph
- A node is a cell; an edge points from a formula to each cell or range it reads.
- **Blocks:** group neighbouring cells whose formulas are identical in R1C1 form (for example, a column of
  `=B2*C2`, `=B3*C3`, …) into one block. A sheet with 50,000 formulas often has only 40 blocks, and
  that's what makes the map readable.
- **Roles:**
  - *Input:* a constant that formulas read
  - *Calculation:* a formula that other formulas read
  - *Output:* a formula that nothing reads
  - *Unused:* a constant nothing reads
- Trace **precedents** (what feeds this?) and **dependents** (what does this affect?) recursively,
  across sheets.
- **Performance target:** a 20 MB workbook with 200k formulas is analysed in under 15 seconds. The HUD
  stays smooth by working on blocks and loading cell detail on demand.

## Risk checks (each with severity, location, a plain explanation and "why it matters")
| Check | Severity |
|---|---|
| Error values in results (`#REF!`, `#DIV/0!`, `#N/A`, `#VALUE!`…), and `#REF!` inside formulas | High |
| Circular references | High |
| **Inconsistent formula:** one cell in a block differs from its neighbours (the classic copy-paste mistake) | High |
| **Total misses rows:** a SUM or AVERAGE over a range that stops just short of adjacent numbers in the same column or row | High |
| Hardcoded numbers inside formulas (`=B5*1.07`). Ignore 0, 1, 100 and obvious ones like 12 months, 24 hours | Medium |
| Formulas pointing at empty cells | Medium |
| Links to other workbooks (external references) | Medium |
| Numbers stored as text that formulas read | Medium |
| Hidden or very hidden sheets, rows or columns that contain formulas or inputs | Low (info) |
| Volatile functions (INDIRECT, OFFSET, NOW, TODAY, RAND): fragile and slow | Low |
| Very long or deeply nested formulas (complexity score) | Low |
| A formula that was overwritten with a typed number in the middle of a block of formulas | High |

False positives are worse than misses. Every check needs tests for both cases. The user can dismiss
a risk in the HUD (stored next to the file as `<file>.sheetxray.json` only if they ask, otherwise in memory).

## The HUD (local web page, like timestone)
Local server on 127.0.0.1 (security as in CLAUDE.md), opened in the default browser.
Look: an **original "x-ray lightbox" design**. Dark, with the workbook glowing in cool cyan like a
film on a lightbox, crisp and professional. Easy to restyle later.

1. **Overview (landing):** file name, sheets, formula count, block count, a health score, and the top risks.
2. **Workbook map:** sheets as panels with arrows showing which sheets feed which (with counts).
   Click a sheet to zoom in.
3. **Sheet map:** blocks laid out roughly where they sit in the grid, coloured by role
   (input / calculation / output), with arrows. Hover shows the label and formula; click selects.
4. **Grid view:** the actual sheet as a grid, colour-coded by role (like an X-ray of the cells),
   with risk markers. Toggle between map and grid.
5. **Formula panel** (for the selected cell or block): pretty-printed formula with labels, the
   plain-English sentence, the cached value, and "Feeds from" and "Feeds into" lists you can click
   through. A **"Trace"** button highlights the whole chain on the map, backwards or forwards.
6. **Risks panel:** grouped by severity. Click one to jump to the cell. Dismiss button.
7. **Search:** find by label, address, sheet, function name or value.

## Milestones
1. **Engine:** zip/XML reading, workbook model (shared and array formulas, names, tables, hidden
   sheets, external links), formula parser, labels, dependency graph, blocks, roles, all risk
   checks, and `scan` (text + `--json`). Tests for every piece, including a big generated workbook for performance.
2. **The HUD:** all views above, smooth on big files. Run it for real on test workbooks and on `samples/`.
3. **Polish and ship:** `report` (one self-contained HTML file), `--demo` with a built-in workbook
   full of deliberate mistakes, **optional AI explanations** (off by default; uses the `claude` CLI if
   installed or an `ANTHROPIC_API_KEY`; shows exactly what will be sent and asks first),
   README with screenshots and a spot for a demo GIF, and packaging. Publish only when the owner asks.

## Out of scope for v0.1
Editing or fixing the spreadsheet, recalculating formulas, `.xls`/`.ods`/`.xlsb`, VBA analysis,
Power Query / Power Pivot internals, charts and pivot tables (beyond noting that they exist).
