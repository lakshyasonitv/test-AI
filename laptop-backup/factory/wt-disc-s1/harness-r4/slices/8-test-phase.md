# Step 8: test phase (Tester, after slices 1 to 7 are committed)

- Not a build slice. No product code. The Tester runs it; every live step needs the user's go-ahead first.
- Before any live run: check nothing else is using port 3001 or running an agent run (memory: check before restart).
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` sections 6 and 7, risks R8 to R10. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC12 to AC14 and AC20 to AC25. Review `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/reviews/arch-r1.md`.
- Fix-as-you-go: a failure found here goes back to the Developer as a fix on the slice it belongs to (a new commit on `discovery/transitions`). A fix to a fingerprinted file before T4 needs no extra re-record. A fix after T4 needs T4 again.
- All result notes go to `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/`.

## Live command form (every live step)

Never `npm run bench -- --live` (it reads `.env` from the worktree, which has none). Never copy `.env` into either worktree. Use the established env file directly:

```sh
ENVF="C:/Users/Lakshya Soni/Documents/testbench/test-AI/.env"
BENCH() { node --env-file="$ENVF" --import tsx src/bench/cli.ts "$@"; }
IDS=$(npx tsx -e 'import("./src/bench/tasks.ts").then(m => console.log(m.tasks.filter(t => t.mode === "offline").map(t => t.id).join(",")))')
[ "$(echo "$IDS" | tr ',' '\n' | grep -c .)" -eq 27 ] || { echo "IDS is not the 27 fixture ids"; exit 1; }   # same command as every BENCH --live line
```

Tool shells keep no variables or functions between calls. So **every live command runs in one invocation together with this whole block**: the block, then the `BENCH --live ...` line, in the same command. The guard must sit in that same command: an empty `IDS` (`--only ""`) silently runs all 33 tasks, including the four public sites, and the `--only intake` pre-flight cannot catch that.

Every fixture run passes `--only "$IDS"`. A bare `--live` also runs the four public-site tasks (saucedemo, qa-single-select, qa-practice-form, fileeater) and both explores. That breaks AC13's task set, inflates AC23's passed-expected calls and AC14's denominator, and sends traffic to real sites (architecture R8).

## Pre-flight (before T1.4, T1.5, T4 and T5)

1. The env file exists: `test -f "$ENVF"`. Check key names only, never values: `grep -oE '^[A-Z_]+=' "$ENVF" | sed 's/=$//'`. The Azure provider keys the bench uses must be listed (`LLM_PROVIDER`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, and the deployment names if set there). Do not change the file.
2. Abort rule: run `BENCH --live --repeats 1 --only intake` (no `--record`). Open its results file: the `intake` repeat must show `calls > 0`, and `modelSeen` must be non-empty. If either fails, **stop the phase** and report; do not start the long run.
3. During every long run, watch the first log line (`<first task> #1: ..., N calls`). If it shows 0 calls, stop the run (Ctrl-C) and report.

## T0. Build gate (offline, no keys)

In wt-disc-8 at the S7 commit:
1. `npm run typecheck`, then every test file one at a time (agentWander and exploreCases flake in parallel). Only the end-to-end case "the offline runner, end to end on recorded answers" in `tests/bench.test.ts` may be red. List any failing test by name.
2. `npm run bench -- --null` -> 0/18 pairs, 0 false passes. Diff per-task outcomes against the S3 gate's null file (same one-liner as slices 4 to 7).
3. Re-run the AC18 grep over the whole Batch 2 diff (S6 and S7 added rule text after S5's grep): `git diff 6401d8e..HEAD -- src/agent skills | grep '^+' | grep -iE "basket|[0-9] items"` must be empty.
4. Re-run the AC16 fixture-word test: `npx vitest run tests/agentExamples.test.ts`, and check by eye that the added `+` lines of `git diff 6401d8e..HEAD -- src/agent skills` hold no fixture name or value.
5. `npm run bench` (offline) reports stale here: expected until T4.

## T1. Baseline, the "before" (AC13)

In wt-disc-s1 (`<S3>` = the slice 3 commit):
1. `git -C <wt-disc-s1> status --porcelain -- src skills tests` is empty.
2. `git -C <wt-disc-s1> diff --stat 6401d8e <S3> -- . ":(exclude)src/bench" ":(exclude)src/llm" ":(exclude)tests"` is empty.
3. `git -C <wt-disc-s1> switch -c harness-r4-baseline <S3>`. A kept branch, never pushed, never merged.
4. `npm run bench` (offline) -> 81/81, 0 stale, 0 false passes, `pairs 18/18`, exit 0, and the printed fingerprint equals 6401d8e's (from the S3 report).
5. `npm run bench -- --null` -> 0/18 pairs, 0 false passes. Save the "null agent got these right" list.
6. Pre-flight. Then, with the user's go-ahead: `BENCH --live --repeats 3 --only "$IDS"` (about 50 min). This file is **the "before"**. Its `commit` is `<S3>`.
7. Pre-flight already done. `BENCH --live --only explore-greenleaf,explore-northwind` (about 5 min): screens, transitions, duplicates, calls, time. Read the Greenleaf order count before and after from the log.
8. `git -C <wt-disc-s1> switch discovery/sprint1`.

Write `baseline.md`: the before-file path, the summary block (tokens in/out/cacheRead, cost, errors, invalid rate per kind, `invalidShare`), pass^k and flips, `calls over 8 passed-expected tasks`, both explore results, the null finding.

## T2. I6 go/no-go (AC14)

From the before-file (27 fixture tasks only): **go** if any repeat has `error: "invalid_reply"` or `summary.invalidShare >= 0.02`. Otherwise **no-go**: `git revert --no-edit <S7>` in wt-disc-8.

If any commit landed on `discovery/transitions` after S7, redo the revert check before T4 either way: the revert applies cleanly (on a scratch branch if the decision was go), `npm run typecheck` passes, and the Batch 2 test files pass one at a time (`agentExamples`, `agentErrorText`, `agentClickUntil`, `agentFillAll`, and `agentSchema` plus `llmSchemaFallback` if kept).

Write `i6-decision.md`: the numbers, the decision, the revert commit if any.

## T3. Action-list audit (AC20)

Write `action-audit.md`: every action kind, which skills list it (from `skills/*/SKILL.md` `tools`), the per-kind call counts from the before-file's per-call `log`, and overlaps (`fill` vs `fill_all`, `click` vs `click_until`, `submit` vs `click`, `stop` vs `done`).

Removal rules:
- Kinds added this round (`click_until`, `fill_all`) are not removal candidates: T1 has zero calls for them by construction.
- Nothing is removed from a skill that no fixture runs (fill-form, upload-file; for example `reopen`). All 27 fixtures use the general skill.
- AC20's "no fixture task's live run needs it" is a necessary condition, not a sufficient one.
- Any removal needs the Product Lead's sign-off, recorded in `action-audit.md` before the Developer's commit. The removal is one commit before T4.
- Removing nothing is fine and is the default.
- After T5, append the after-file's per-kind counts.

## T4. One re-record (AC22)

In wt-disc-8 at the final tip (after T2's revert, if any, and T3's commit, if any). Pre-flight first, then with the user's go-ahead:
1. The one full re-record: `BENCH --live --record --only "$IDS"` (about 17 min). This 27-id `--only` is the full re-record, not AC22's restricted kind.
2. AC22's restricted `--only`: only for tasks logged "recording not saved", as `BENCH --live --record --only <those ids>`. Name each in `rerecord.md`.
3. `npm run bench` (offline) -> 81/81, 0 stale, 0 false passes, `pairs 18/18`.
4. `npm run bench -- --null` -> 0/18 pairs, 0 false passes.
5. `npx vitest run tests/bench.test.ts` is green again (its end-to-end case replays the real cassettes; red since slice 4).
6. Commit the cassettes (no Co-Authored-By lines). Do not push.

## T5. Proof against the baseline (AC23 to AC25)

1. Pre-flight, then with the user's go-ahead: `BENCH --live --repeats 3 --only "$IDS"`. This file is **the "after"**.
2. `npm run bench -- --compare <before> <after>`. Save the output to `compare.md`, with:
   - the AC23 results: 0 false passes; clustered mean diff not below 0 by more than one clustered SE; flipping count not above the baseline's; `calls over 8 passed-expected tasks` lower than the baseline's (N must print 8); every worse task named. Each reported as **met** or **not met**, exactly as measured.
   - AC18: `basket` passed 3/3 and `basket-dead` failed 3/3.
   - Per task, the `click_until` and `fill_all` call counts from the after-file's per-call `log`, and whether `basket` reached "3 items" through `click_until`. If the new kinds went unused, write "AC18 met on outcome; click_until not exercised live" (or the AC19 equivalent for `fill_all`).
   - Output tokens before and after (from both summaries), because the schema adds nulls (R10). If I6 was kept, note that `judgeReply` drops nulls, so after-run validity is slightly more lenient than before-run validity.
   - No prompt change and no rerun of the after-run to improve a number. Rerun once only after an environment failure (provider outage, browser crash), and write down the reason.
3. Explores: `BENCH --live --only explore-greenleaf,explore-northwind`. Both sites no worse than T1 on screens, transitions and duplicates; Greenleaf places exactly one new fixture order; calls and time reported. One rerun per miss; two misses in a row is a regression.
4. `npm run typecheck`; full `npm test` run sequentially. Check `git log 6401d8e..HEAD` has no Co-Authored-By line, and that no env, Azure or main-branch change was needed.
5. Append the after-file's per-kind counts to `action-audit.md`.
