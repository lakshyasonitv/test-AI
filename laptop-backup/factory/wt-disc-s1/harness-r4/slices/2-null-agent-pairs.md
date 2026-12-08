# Slice 2: null agent and paired twin scoring (I2)

- Batch 1. After slice 1 is committed. Runs alone.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` sections 2.2, 2.5, 2.6, 2.7. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC7 to AC9.
- One commit. No Co-Authored-By or Claude lines.

## Goal

`npm run bench -- --null` runs the 27 fixture tasks with a do-nothing agent and proves it scores 0 pairs. Every run prints `pairs k/18`, where a pair only scores when the base task passed in every repeat and its twin failed in every repeat.

## Acceptance criteria owned

AC7, AC8, AC9.

## Files you may touch

- `src/bench/score.ts`: `pairs(rows)`.
- `src/bench/run.ts`: `nullChooser()`; `BenchOptions.mode` gains `"null"`; null mode reads no cassette; `runBench` saves `pairs` always and `nullFinding` in null mode.
- `src/bench/results.ts`: `BenchResult.mode` gains `"null"`; optional `pairs`, `nullFinding`; `readScorecard` ignores `mode === "null"` files for both `latest` and `previous`.
- `src/bench/cli.ts`: `--null` flag (strip model keys as offline), label `null agent`, `pairs k/18` line, null-agent finding list, exit code.
- New `tests/benchPairs.test.ts`.

## Interfaces to honour

- `nullChooser()`: same `Chooser` shape as the others. `choose()` returns `{ action: "done" }`, never imports or calls `llm`. It logs one `CallLog` per call: all numbers null, `finish: null`, `valid: true`, `kind: "done"`.
- `pairs(rows)` returns `{ scored, total, list: { base, twin, scored }[] }`. Derived from `twinOf` on the rows only. Never a hand-written list. A pair scores only when the base and twin both ran, the base has at least one repeat and every base repeat outcome is `passed`, and every twin repeat outcome is `failed`.
- In null mode: tasks with `mode` `live` or `never` are skipped exactly as offline skips them. No stale check (there is no cassette).
- `nullFinding`: ids of run tasks where every repeat was correct (`outcome === expected`). Expect `wall` and several twins. Printed as "null agent got these right (a finding, not an error): ...".
- Exit code in null mode: 2 if any false pass (existing rule), else 4 if `pairs.scored > 0` with the pair names printed, else 0. In other modes the exit code is unchanged by pairs.
- Print the pairs line after the totals in every mode: `pairs 18/18` (or `k/18`).

## Tests (tests/benchPairs.test.ts)

1. Synthetic rows: base passed (all repeats) + twin failed (all) -> scores.
2. Base passed + twin passed -> 0.
3. Base failed + twin failed -> 0.
4. Base with one failed repeat of three -> 0.
5. A twin whose base did not run -> not scored; `total` counts run twins only.
6. Pairs derived from `twinOf`: with the real `tasks` list (fixture group, offline mode), the derived list has 18 entries and every twin points at an existing base.
7. `nullChooser` returns `{action:"done"}` and the test file does not mock `llm` (prove no call: mock `../src/llm/client.js` with a `vi.fn` that throws, and see it is never called).
8. `readScorecard` on a temp dir with an offline file then a newer null file: `latest` is the offline file.

Run one at a time: `npx vitest run tests/benchPairs.test.ts`, `tests/bench.test.ts`, `tests/benchCost.test.ts`. `npm run typecheck`.

Offline checks (no keys): `npm run bench` -> 81/81, 0 stale, `pairs 18/18`, exit 0. `npm run bench -- --null` -> table labelled "null agent", `pairs 0/18`, 0 false passes, exit 0. Paste both outputs' last 15 lines into the slice report.

## Must NOT

- Touch any fingerprinted file (`src/agent/**`, `skills/**`).
- Touch `tasks.ts`, `pages.ts`, `sites/**`, `cassettes/**`, or any check. The twin list comes from `twinOf`.
- Make a null run the "previous scorecard" for a real run, or write cassettes in null mode.
- Build pass^k, flip or `--compare` (slice 3).
