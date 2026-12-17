# sheetxray: instructions for Claude Code

sheetxray is an X-ray for spreadsheets. Give it any `.xlsx` file and it opens a local, interactive
map of how the workbook works: where the inputs are, how the calculations flow, what each giant
formula means in plain English, and where the risky mistakes are hiding.
The full spec is in `docs/SPEC.md`. Read it before starting any milestone.

## Who you're working with
- The owner is a student who builds open-source projects for GitHub and npm (previous projects:
  `sacredline`, `snapsense`, `timestone`). They're on **Windows**, use **Git Bash**, and are not an
  experienced programmer. Explain what you did in plain words, briefly.
- They want something genuinely useful that people will star and use. Quality over speed.
- They prefer **big chunks of work**: build, test yourself, and only stop for them when a prompt says so.
- When you give them commands to run, **label exactly where each one goes**:
  "Git Bash (window 1)", "Git Bash (window 2)", or "browser".

## Non-negotiable rules
1. **Never modify the user's spreadsheet.** sheetxray only reads. It opens files read-only, and if
   Excel has the file locked it copies it to a temp folder first and reads the copy.
2. **Nothing leaves the computer** unless the user explicitly turns on the optional AI feature
   (milestone 3). Even then, show what will be sent before sending it.
3. **Treat every spreadsheet as untrusted input.** Escape all cell text in the HUD and in reports
   (a cell can contain `<script>`). Never expand XML entities or DTDs. Cap the uncompressed size of
   zip entries (zip-bomb protection). Never run macros (sheetxray doesn't execute anything from the file).
4. **Windows first.** Paths with spaces, files locked by Excel, `~$` lock files, long paths.
5. **Zero runtime dependencies** unless there's no reasonable alternative. Read the zip with
   `node:zlib` (inflateRaw) and write a small, fast XML reader yourself. Node >= 20.
6. **Local only.** The HUD server binds to 127.0.0.1, checks the Host header, and requires a custom
   `x-sheetxray: 1` header on every POST.
7. **Correctness over cleverness.** A wrong dependency arrow or a false "risk" destroys trust.
   Every risk check needs tests for both "flags it" and "doesn't flag a correct sheet".

## How to work
- Work milestone by milestone, but when a prompt says to do several, do them without stopping.
- Write tests alongside the code (`node:test`, run with `npm test`). Build test workbooks with a
  tiny xlsx writer in `test/helpers/`, so tests never depend on files that aren't in the repo.
- If `samples/` contains real spreadsheets (it's gitignored), run sheetxray on all of them as a
  smoke test. Never commit them.
- After each milestone: `npm test`, run it for real, fix what's broken, then commit with a clear message.
- Keep files small and readable, with a short comment at the top of each saying what it's for.
- If something in the spec turns out to be a bad idea in practice, say so and propose a change.
- Don't publish to npm or push to GitHub unless the owner asks.

## Commands
- `npm test`: run all tests
- `node bin/sheetxray.js <file.xlsx>`: run from source
