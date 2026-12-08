# Slice 3: pass^k, flip and paired comparison (I3) + Batch 1 gate

- Batch 1. After slice 2 is committed. Runs alone. Its commit is the **Batch 1 tip**: the baseline branch takes `src/bench`, `src/llm` and `tests` from it (architecture.md section 6).
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` sections 2.5 and 2.8. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC10 to AC12.
- One commit. No Co-Authored-By or Claude lines.

## Goal

For k >= 2 repeats the bench prints whether each task was right every time and whether its repeats disagree. `npm run bench -- --compare A B` compares two saved results files task by task, with a standard error clustered by twin family. It must work on files written by this branch **and** on files written by the untouched 6401d8e bench (those lack `agent`, `summary`, `pairs`).

## Acceptance criteria owned

AC10, AC11, AC3 (compare labels and model warning), AC12 (Batch 1 gate).

## Files you may touch

- `src/bench/score.ts`: `TaskScore.allCorrect`, `TaskScore.flip` in `scoreTask`; `totals()` gains `allCorrect`, `flipping`; `compare(a, b)`.
- `src/bench/results.ts`: the `totals` type gains the two fields (optional, so old files still type-check when read).
- `src/bench/cli.ts`: per-task `pass^k` and `flip` columns or lines when `repeats >= 2`; totals line `all-correct x/y, flipping z`; label `replay (deterministic)` in offline mode; `--compare <fileA> <fileB>` branch that reads two files, prints, and exits before `runBench` is imported or any browser starts.
- New `tests/benchCompare.test.ts`.

## Interfaces to honour

- `allCorrect = repeats.length >= 2 && every repeat correct`. `flip = the repeats end in more than one distinct outcome`.
- `compare(a, b)`: see architecture.md 2.8. Uses only `tasks[].id, expected, twinOf, ran, repeats[].outcome` and top-level `mode, commit, model, modelSeen?, agent?`. Rate = repeats with `outcome === expected` / repeats, recomputed from repeats (not from `score`). Diff = b - a. Cluster key `twinOf ?? id`.
  - Naive SE = sample SD of diffs / sqrt(n).
  - Clustered SE = sqrt( G/(G-1) * sum over clusters g of ( sum over i in g of (d_i - mean) )^2 ) / n.
  - Both 0 when n < 2 or G < 2.
  - Refuse (`{ refused: "..." }`, exit 1 with that message) when either `mode === "null"` or the sets of run task ids differ.
  - Model warning (AC3): when **both** files have `modelSeen`, warn "model id differs: X vs Y" when the sorted `modelSeen` lists differ. Only when either file lacks `modelSeen`, fall back to comparing `model`. (A live run's `model` is always `azure:main`, so comparing `model` alone can never catch a silent swap behind the deployment name.) Labels print `modelSeen` joined, or `unknown` when missing.
  - Different `agent` fingerprints never block and are only printed as labels (missing -> `unknown`).
- `compare` also returns, for each side, `flipping` (tasks whose repeats end in more than one outcome) and `passedCalls` (sum over the run tasks with `expected === "passed"` of the mean `repeats[].calls`). Both come from `repeats[]`, which 6401d8e files have. AC23 reads them.
- Printed: one line per task `id | a | b | diff`, then `flipping a -> b`, `calls over N passed-expected tasks a -> b` (N = the number of run tasks with `expected === "passed"`; it must print 8 for the fixture set, so a run that also holds public-site tasks shows a different N and the Tester notices), then `mean diff`, `clustered SE (G clusters)`, `naive SE`, both commits and fingerprints, any warning. Also list tasks whose diff < 0 as "worse:".

## Tests (tests/benchCompare.test.ts)

1. `scoreTask` with 3 repeats all correct -> `allCorrect: true, flip: false`; 2 correct + 1 wrong -> `false, true`; 1 repeat -> `allCorrect: false`.
2. `totals` counts `allCorrect` and `flipping`.
3. Known numbers: tasks `A`, `A-t` (twinOf A), `B`, `C`; diffs 1, 1, 0, 0. Expect mean 0.5, naive SE 0.288675 (to 1e-6), clustered SE 0.375 with G = 3.
4. Two identical files -> every diff 0, mean 0, both SE 0.
5. A null file on either side -> refused. Different task sets -> refused.
6a. `flipping` and `passedCalls` per side on a synthetic pair of files give the expected numbers.
6. An old-style file (no `agent`, `summary`, `pairs`; `totals` without the new fields) compares fine; label shows `unknown`.
7. Model warning: (i) both files have `modelSeen`, same `model` (`azure:main`), different `modelSeen` -> a warning, not a refusal; (ii) same `modelSeen` -> no warning; (iii) one file lacks `modelSeen` and the `model` values differ -> a warning; the label for the missing side prints `unknown`.

Run one at a time: `tests/benchCompare.test.ts`, `tests/bench.test.ts`, `tests/benchPairs.test.ts`, `tests/benchCost.test.ts`. `npm run typecheck`.

## Batch 1 gate (AC12), run at the end of this slice

1. In wt-disc-s1 (read-only, do not change it): compute the 6401d8e fingerprint with `npx tsx -e 'import("./src/bench/cassette.ts").then(m => console.log(m.agentFingerprint()))'` (the 6401d8e bench does not print it).
2. In wt-disc-8: `npm run bench` (offline). It must read 81/81, 0 stale, 0 false passes, `pairs 18/18`, exit 0, `replay (deterministic)`, and the same fingerprint as step 1.
3. `npm run bench -- --null` -> `pairs 0/18`, 0 false passes. **Write this null results file's path in the slice report.** Slices 4 to 7 diff their own null runs against it (the smoke test while replay is red).
4. `npm run bench -- --compare <the step 2 file> <the step 2 file>` -> mean 0.
5. `npm run typecheck`. Full `npm test` is run sequentially by the Tester at the end of the build, not here.
6. `git diff --stat 6401d8e -- src/agent skills` is empty.

Report all six outputs in the slice report.

## Must NOT

- Touch any fingerprinted file, `tasks.ts`, `pages.ts`, `sites/**`, `cassettes/**`, or any check.
- Require any field that a 6401d8e results file does not have.
- Start a browser or a model call for `--compare`.
- Run a live bench.
