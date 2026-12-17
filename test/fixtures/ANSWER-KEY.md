# sheetxray sample pack: answer key

Seven synthetic workbooks, built to behave like files saved by Excel:
- real formulas, with their calculated results stored in the file;
- **shared formulas** (how Excel stores filled-down / filled-across formulas);
- Excel-only details: `_xlfn.XLOOKUP`, a very hidden sheet, a 3D reference, an Excel Table.

Files marked **MISTAKES** contain deliberate errors listed below. Files marked **clean** should
produce **no High or Medium risks**. A false alarm on a clean file is a bug.

How they were made: generated with openpyxl, recalculated by LibreOffice, then converted to
Excel-style storage. Every formula and value was checked against two independent readers.
The scripts are in `_how-these-were-made/`. These files contain no real data, so they're safe to
commit as test fixtures.

---

## 01-personal-budget-clean.xlsx
Sheets: Budget, Settings. Uses a defined name (`SavingsGoal`). Lots of horizontal and vertical shared formulas.
**Expected:** no High or Medium risks.
**Must not flag:** the `0` in `IF(B8=0,0,…)`; `Settings!$B$3` (a real input used in row 26).

## 02-personal-budget-MISTAKES.xlsx
| # | Cell | What's wrong | Expected check |
|---|---|---|---|
| 1 | Budget!E21 | `=SUM(E11:E19)` misses the Misc row (E20). Every other month sums rows 11–20 | **High:** inconsistent formula + total misses rows |
| 2 | Budget!H23 | Typed number `412` sits where every other month has `=x8-x21` | **High:** formula overwritten with a typed number |
| 3 | Budget!M24 | `=M23/M8` shows `#DIV/0!` (no December income) | **High:** error value |
| 4 | Budget!G13 | Groceries typed as text `"315"`, so the SUM in G21 silently ignores it | **Medium:** number stored as text |
| 5 | Budget!B25:M25 | `IF(…>=Settings!$B$4,…)` points at an **empty** cell (the goal is in B2), so it always says "Yes" | **Medium:** reference to empty cell |
| 6 | Budget!B26:M26 | `=B8*0.0725` has a tax rate buried in the formula | **Medium:** hardcoded number (ideally reported once for the whole row) |

## 03-loan-amortization-clean.xlsx
Sheets: Inputs, Schedule (360 rows × 8 columns, about 2,900 formulas stored as 8 shared groups), Summary.
Six defined names (`LoanAmount`, `AnnualRate`, `Years`, `PerYear`, `FirstPayment`, `Payment`).
Uses PMT, EDATE, ROUND, MAX and dates.
**Expected:** no High or Medium risks.
**Must not flag:** the `1` in `=A2+1`; the `2` in `ROUND(…,2)` (a "digits" argument, not a business number).
**Good test for:** shared-formula expansion, names in labels ("Interest = Begin balance × AnnualRate / PerYear"),
cross-sheet flow (Inputs → Schedule → Summary), and dates.

## 04-gradebook-MISTAKES.xlsx
Sheets: Grades, **Weights (very hidden)**, Scale.
| # | Cell | What's wrong | Expected check |
|---|---|---|---|
| 1 | Grades!M12 | `=AVERAGE(B12:F12)` skips HW6. Neighbours use `B:G` | **High:** inconsistent formula |
| 2 | Grades!O18 | Uses hardcoded `0.3` for the homework weight, where every other row uses `Weights!$B$2` | **High:** inconsistent formula + **Medium:** hardcoded number |
| 3 | Grades!M30:O30 | Class averages use rows 4–27 and miss the last student (Grace, row 28) | **High:** total misses rows |
| 4 | Weights sheet | Very hidden: Excel's menus can't even unhide it, and the weights live there | **Low (info):** very hidden sheet with inputs |
| 5 | Grades row 31 | Hidden row containing a formula (`=90-MAX(O4:O28)`) | **Low (info):** hidden row with formula (+ the `90` may be flagged as hardcoded) |
| 6 | Grades!B34 | `_xlfn.XLOOKUP(…)`: a modern Excel function with the `_xlfn.` prefix | Not an error. It should display as `XLOOKUP` and be explained |

**Must not flag:** the `2` and `TRUE` in `VLOOKUP(…,2,TRUE)`; the `0` in `MATCH(…,0)`.
Note: Theo (row 27) has only one homework score. That's fine, not an error.

## 05-sales-model-MISTAKES.xlsx
Sheets: Assumptions, Prices, Q1, Q2, Q3, Q4, Summary.
| # | Cell | What's wrong | Expected check |
|---|---|---|---|
| 1 | Q3!E7 | Headlamp COGS uses `Assumptions!$B$5` (marketing %) instead of `$B$4` (COGS %) | **High:** inconsistent formula |
| 2 | Summary!B10:E13 | Bonus depends on net income, which depends on bonus. Excel shows 0s | **High:** circular reference |
| 3 | Summary!B17 | `INDIRECT(…)`: volatile, and hides which sheet it reads | **Low:** volatile function |
| 4 | Assumptions!B8 | "Shipping cost per unit" is never used by any formula | **Low (info):** unused input |
| 5 | Assumptions!B3 | "Price increase per year" is never used (prices come from the Prices sheet) | **Low (info):** unused input |

**Good test for:** the workbook map (Prices + Assumptions → Q1→Q2→Q3→Q4 chain → Summary),
the **3D reference** `SUM(Q1:Q4!C10)` in Summary!B15, and quarter-over-quarter references (`Q2!C4` reads `Q1!C4`).

## 06-inventory-table-clean.xlsx
Sheets: Stock (an **Excel Table** named `Inventory`), Summary. A defined name `Reorder_Level`.
Structured references: `Inventory[[#This Row],[Qty]]`, `Inventory[Value]`, `Inventory[Reorder?]`.
**Expected:** no High or Medium risks.
**Good test for:** structured-reference parsing and labels (column names make great labels).

## 07-big-model-200k-formulas.xlsx
Sheets: Transactions (40,000 rows × 5 formula columns, 200,000 formulas, stored as 5 shared groups),
Rates, ByRegion (SUMIF over 40,000 rows).
**Expected:** no High or Medium risks, and analysed within the spec's speed target (under 15 s).
**Good test for:** performance, block grouping (200,000 formulas should become ~5 blocks), and HUD smoothness.

---

### Not covered by this pack (use a real Excel file if you can)
- Links to other workbooks (external links)
- Array formulas and dynamic-array spills
- Rich text, merged cells, comments, charts, pivot tables
- Files made by real Excel. Free templates from create.microsoft.com download as real Excel-made
  `.xlsx` files and don't need Microsoft 365 to download.
