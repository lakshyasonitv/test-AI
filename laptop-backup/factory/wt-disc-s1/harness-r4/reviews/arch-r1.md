# Architecture review r1: harness-r4 (Product Lead)

- Reviewed: `architecture.md` and `slices/1` to `slices/8` against `prd.md` (approved) and `settings.md`. Date 2026-12-06.
- Code read for facts (read-only): wt-disc-s1 at 6401d8e. One read-only `npx tsx -e` listed the task modes. Nothing was run live and nothing was edited.

## Short version

The design is sound and the slicing is right:
- Batch 1 does not touch the fingerprint.
- Batch 2 sits behind one re-record.
- I6 is its own revertable commit.
- Every AC has an owner.

No re-slicing is needed. But some slice text would produce wrong evidence or unsafe behaviour if built as written:
- The live runs pick the wrong task set.
- The model-swap warning can never fire.
- `fill_all` would tick checkboxes the model never chose.
- `click_until` can overshoot a counter that updates late.
- The action audit's removal rule is satisfied automatically for the new kinds and for product-only kinds.

These are text changes to slices 3 to 8 and the architecture. **Slices 1 and 2 can start now.** Their only open point is the price table, answered in section 5.

## 1. Every AC has an owner and a proof

| AC | Owner | Proof | Gap (item) |
|---|---|---|---|
| AC1 | S1 | benchCost tests 1, 2, 3 | |
| AC2 | S1 | benchCost test 4 (all 11 classes); `unclassified` print line | |
| AC3 | S1 (record), S3 (labels, warning) | benchCompare tests 6, 7 | **2** |
| AC4 | S1 | benchCost test 6; summary print | price: section 5 |
| AC5 | S1 | benchCost test 5; offline 81/81 | |
| AC6 | S1 | benchCost test 7 (canary) | note A |
| AC7 | S2 | benchPairs tests 7, 8; `--null` run | |
| AC8 | S2 | benchPairs tests 1 to 6 | |
| AC9 | S2 | `--null` run, exit 4 rule | |
| AC10 | S3 | benchCompare tests 1, 2 | |
| AC11 | S3 | benchCompare tests 3 to 6a. I checked the formula: test 3's numbers are right (mean 0.5, naive 0.288675, clustered 0.375) | |
| AC12 | S3 gate | six gate outputs | |
| AC13 | T1 | baseline.md | **1, 9, 10** |
| AC14 | T2 | i6-decision.md | **1** (denominator) |
| AC15 | S4 | agentErrorText tests 1 to 5 | |
| AC16 | S4 (S5, S6 extend) | agentExamples tests 1 to 3 | **13a, 13b**, deviation 1 |
| AC17 | S5 | agentClickUntil tests 1 to 6 | **5** |
| AC18 | S5 (code grep), T5 (outcomes) | grep; T5.2 | **8, 13c** |
| AC19 | S6 | agentFillAll tests 1 to 6 | **3, 4** |
| AC20 | T3 | action-audit.md | **7** |
| AC21 | S7 | agentSchema, llmSchemaFallback | **12** |
| AC22 | T4 | rerecord.md; offline, null and bench.test.ts green | **1, 9** |
| AC23 | T5 | compare.md | **1, 8** |
| AC24 | T5.3 | explore numbers | **6** |
| AC25 | T5.4 | typecheck, `npm test`, `git log` check | |

## 2. Rulings on the five deviations

All five are accepted with a condition. The conditions that need a document change are numbered items in section 6.

1. **Explore exempt from AC16. Accepted, on condition.**
   - The claim "explore is deliberately untouched" (architecture §3, line 273) is not true. Explore's skill object uses `fillFormHandler` as its `base` (explore.ts:119), and its plan-fill loop calls `base.act` (explore.ts:488).
   - So three changes reach explore:
     - the S4 loop feedback,
     - the S6 extraction of the single-field body,
     - the S7 `dropNulls`.
   - The condition: reword the claim to "explore's skill files and `src/explore/**` are untouched". Name the loop-level changes that still reach explore, and add the explore tests to the S4, S6 and S7 run lists (item 6).
   - Explore's own examples keep "Full name", which is a fixture field (pages.ts:17, Greenleaf checkout). That stays this round. I will list it for the user at G5 (note B).
2. **Slice 7 edits the product chooser. Accepted, on condition.**
   - It is needed: the product path is the same agent loop, so AC21's "live model calls from the agent loop" covers it.
   - The Architect did not name everything. S7 also edits `src/bench/run.ts` and `src/bench/score.ts`, which are outside the PRD's Batch 2 paths. I accept those too.
   - The condition: every schema change, in `src/stages`, `src/bench`, `src/llm` and `src/agent`, sits in the single S7 commit, so one revert removes all of I6. A test must prove that the product chooser forwards the schema (item 12).
3. **The "before" run is 6401d8e plus the Batch 1 tree. Accepted, on condition.**
   - Simplify it: branch at the S3 commit itself (item 10). `discovery/transitions` started at 6401d8e, so S3's tree is already 6401d8e plus Batch 1.
   - The before-file's `commit` then equals the Batch 1 commit, which is AC13 word for word, and it stays on a kept branch.
   - Afterwards, wt-disc-s1 goes back to `discovery/sprint1`.
   - The dirty flag from untracked `project-brain/` and `s4-logs/` is harmless.
4. **From S4 until the re-record, the offline bench exits 3 and the end-to-end case is red. Accepted, on condition.**
   - Only that one named case may be red. Each slice report lists its failing tests by name, and the case is neither edited nor skipped.
   - Each Batch 2 slice also runs `npm run bench -- --null`, which needs no cassette and no key. It diffs the per-task outcomes against the S3 null run, as a cheap end-to-end smoke test while replay is red (item 11).
5. **Slice 4 removes the inline JSON examples from three SKILL.md files. Accepted, on condition.**
   - Each rule keeps its meaning and its label.
   - "Never put a value in fill" stays.
   - Some guidance lived only in an example. That guidance stays in words: the upload-file scroll rule (SKILL.md:25) still says to scroll using the heading's exact name.
   - A test proves no `{"action"` is left in those three files (item 13b).

The order change (AC13 and AC14 coming after Batch 2 is built rather than between the batches) is the user's decision in settings.md. Building S7 now and reverting it on a no-go is the right way to honour it.

## 3. Scope check

Nothing out of scope crept in:
- No A7 or thin-sibling work, no A9 prompt reordering, and no web dashboard.
- No logging on the product path. The `LlmResult` fields are type and data only, which fits "cost log on the bench only".
- No fixture, twin or check changes.
- `modelSeen`, `passedCalls`, `flipping`, `dropNulls` and the "already showing" note each serve a named AC.
- The single-field extraction in S6 serves the "no copy" rule.

## 4. Specific checks the Foreman asked for

**`fill_all` safety (`holdSubmit` per field).**
- Yes, it is applied per field: slice 6 step 4 and test 4, architecture R5.
- It needs these additions:
  - the release must sit in a `finally` for each field, before the next field's hold;
  - when the bypassed loop guards would refuse a field, `fill_all` refuses it too: an open dialog, or a control that is not interactable (loop.ts:478-486);
  - the stop rule must match the architecture ("count changed", not "more"), and a URL change also stops it (item 4).
- There is a bigger gap: checkboxes and radios have no code-made value. As written, `fill_all` would tick every planned optional checkbox, and pick the first radio of a group the goal does not name. Those are the model's choices today (item 3).

**AC18 and AC23 reported honestly if the model ignores the new actions.**
- R4 and R7 say the right thing, but nothing in T5 measures it.
- The after-file already logs each call's `kind`. compare.md must show, for every task, how many times `click_until` and `fill_all` were used, and whether `basket` reached its target through `click_until`.
- A missed AC23 criterion is reported as missed, with no prompt tuning and no rerun to chase it (item 8).

## 5. Price table for slice 1

**Yes, slice 1 should use it.** gpt-5-mini is the `main` deployment's model (research R3: "Stay on gpt-5-mini"). The source is already in the repo. Suggested constant and comment:

```ts
/** USD per 1M tokens. Source: OpenAI list prices (openai.com/api/pricing; GPT-5 mini model page) as recorded in
 *  research/discovery-research/models.md, read 2026-12-05. The Azure price for this deployment is not confirmed (the Azure
 *  pricing page rendered no prices), so cost is an estimate. That source gives no cached-input price: cached input is
 *  billed here at the full input price, so cost is an upper bound whenever cache reads occur. */
export const PRICES = { source: "OpenAI list price via research/discovery-research/models.md, 2026-12-05; Azure not confirmed; cached input at full price (upper bound)",
  models: { "gpt-5-mini": { in: 0.25, cachedIn: 0.25, out: 2.0 } } };
```

- `gpt-4.1-mini` ($0.40 in, $1.60 out, same source) may be added. It is the lite deployment. Nothing else goes in.
- Do not fill in a cached price from memory.
- Match by the **longest** prefix.
- `out` is `completion_tokens`, which already includes reasoning tokens (azureOpenAI.ts:205, 212). That is billed at the output rate, so it is correct.

## 6. Items (REVISE)

1. **The live runs pick the wrong task set.**
   - Where: slice 8 T1.4 (line 18), T4.1 (line 34) and T5.1 (line 43); architecture §6 line 304 and §7 lines 315-316.
   - Change: add `--only <ids>` to each command, with the ids generated from tasks.ts (`tasks.filter(t => t.mode === "offline")`, 27 ids). Say that this 27-id `--only` is the one full re-record, not AC22's restricted "recording not saved" kind. In slice 3 line 33, print "calls over N passed-expected tasks". N must be 8.
   - Why: `runBench` picks from all of `tasks` (run.ts:10, 164), so a bare `--live` run also runs the six live-mode tasks: saucedemo, qa-single-select, qa-practice-form and fileeater, 3 repeats each, plus both explores. That has five effects:
     - it breaks AC13's "27 fixture tasks";
     - it adds 5 expected-passed tasks to `passedCalls` (AC23);
     - it mixes public-site and refs-mode explore replies into `invalidShare`, the AC14 denominator;
     - it runs the explores twice at T1;
     - it sends traffic to real public sites that the PRD did not ask for.
2. **The AC3 model warning can never fire.**
   - Where: slice 3 line 31 and test 7 (line 44); architecture §2.8 lines 193-194 and 201.
   - Change: warn when `modelSeen` differs and both files have it; otherwise compare `model`. Labels print `modelSeen`, or `unknown` if it is missing. Test 7 gets a case with the same `model` and a different `modelSeen`.
   - Why: a live run's `model` is always `azure:main` (run.ts:245). Comparing it can never catch the silent swap behind a fixed name that AC3 exists for.
3. **`fill_all` must not choose ticks.**
   - Where: slice 6 step 3 (line 31); architecture §2.10 line 226.
   - Change: `fill_all` fills typeable fields and native selects only. It ticks a checkbox or radio only when the goal names it, using the same whole-word goal test the radio rule uses (fillForm.ts:475). Every other checkbox or radio is listed as left: "choose with check". Add a test: a planned optional checkbox the goal does not name stays unticked and is named as left.
   - Why: AC19 says "code-made values as today", and ticks have none. general SKILL.md:17 plans required inputs, and every input when the goal names no values. So `fill_all` would tick optional boxes, and the radio group rule would hand an unnamed group to whichever radio comes first in plan order. The intake test cannot catch this.
4. **`fill_all` must keep single-fill's safety.**
   - Where: slice 6 steps 4 to 6 (lines 32-34) and test 4 (line 44).
   - Change:
     - (a) Each field's `held.release()` runs in a `finally`, even on a throw, and before the next field's hold. Use the pattern at explore.ts:485-491.
     - (b) Test 4 also asserts that no field after the held one is filled and that no POST arrived.
     - (c) Stop when the visible-field count differs from the start in either direction, or when `page.url()` changes. This is the architecture's "changed", not the slice's "more".
     - (d) Skip a field and list it as left wherever a single `fill` would refuse it: behind an open dialog (`modalScope`), or not `isInteractable` (loop.ts:478-486).
   - Why: `fill_all` bypasses the loop's per-control checks (loop.ts:463-486) and its hold (529-535). Its safety must equal a single fill's.
5. **`click_until` overshoots a counter that updates late.**
   - Where: slice 5 behaviour step 3 (line 30); architecture §2.9 line 216.
   - Change: after a click whose effect was seen, let the screen settle before the next `shows` check, reusing `waitForScreenSettle` or `settlePage(page, true)` (loop.ts:160-170). Add a test: a counter shows "Updating…" and then the new number about 300 ms later, and the action still makes exactly N clicks.
   - Why: polling stops on "the effect changed OR the text shows". On an async counter the digest changes before the number does, so the next check reads the old number and clicks past the target, which AC17 forbids. The basket fixture updates synchronously (pages.ts:139-141), so the bench would never show this.
6. **Explore still receives loop-level changes.** This is the condition on deviation 1.
   - Where: architecture §3 line 273 and R3 line 322; the run lists in slices 4 (line 57), 6 (line 48) and 7 (line 60).
   - Change: reword as in section 2.1. Add `exploreCases`, `exploreRevealed`, `exploreRewrite`, `agentWander` and `agentWanderG1` to those run lists, one file at a time.
   - Why: explore's fill path is `fillFormHandler` (explore.ts:119, 488). AC24 is the only live guard, and it comes last, at T5.
7. **Rules for the action audit.**
   - Where: slice 8 T3 (line 29); architecture §7 line 314.
   - Change:
     - Kinds added this round are not removal candidates, because T1 has zero calls for them by construction.
     - No removal from a skill that no fixture runs (fill-form, upload-file, for example `reopen`). All 27 fixtures are `general`.
     - AC20's "only if no fixture needs it" is a necessary condition, not a sufficient one.
     - Any removal needs my sign-off, recorded in action-audit.md before the Developer's commit.
     - After T5, append the per-kind counts from the after-file.
   - Why: otherwise the removal condition is satisfied automatically for the new kinds and for product-only kinds.
8. **Report AC18 and AC23 honestly.**
   - Where: slice 8 T5 (line 44); architecture R4 (line 323) and R7 (line 326).
   - Change:
     - compare.md lists, per task, the `click_until` and `fill_all` call counts from the after-file's per-call log, and states whether `basket` reached "3 items" through `click_until`.
     - If the new kinds went unused, write "AC18 met on outcome; click_until not exercised live". Report AC23's calls criterion as met or not met, exactly as measured.
     - No prompt change and no rerun of the after-run to improve a number. Rerun once only after an environment failure (provider outage, browser crash), and write down the reason.
   - Why: the PRD credits I5 with these gains. A pass reached the old way is not I5's, and a missed criterion is the user's call at G5, not a waiver.
9. **Pre-flight check for `.env`.**
   - Where: slice 8, before T1.4, T1.5, T4 and T5 (add to the header, line 4).
   - Change:
     - Confirm a `.env` is in the worktree that runs. Neither wt-disc-s1 nor wt-disc-8 has one today.
     - It must be a copy of the existing one, unchanged, gitignored and never committed. Check key names only and never print values.
     - After the first task, abort if it logged 0 calls or `modelSeen` is empty.
   - Why: per the 2026-12-04 journal, a `--live --record` with no `.env` fell back to gemini with no key and overwrote cassettes. A 50-minute "before" with no model is worthless.
10. **Branch the baseline at S3.**
    - Where: architecture §6 lines 296-302; slice 8 T1 (line 14).
    - Change: replace the path checkout and the commit with `git -C <wt-disc-s1> switch -c harness-r4-baseline <S3>`. Check that `git diff --stat 6401d8e <S3> -- . ":(exclude)src/bench" ":(exclude)src/llm" ":(exclude)tests"` is empty. After T1, switch wt-disc-s1 back to `discovery/sprint1`.
    - Why: it is the same tree, with no throwaway commit, and the before-file's `commit` is the real Batch 1 commit, as AC13 says.
11. **Smoke test while replay is red.** This is the condition on deviation 4.
    - Where: the headers of slices 4 to 7; slice 8 T0 (line 10).
    - Change: each Batch 2 slice runs `npm run bench -- --null` and diffs its per-task outcomes against the S3 gate's null run. Any change is explained in the slice report. The report also lists failing tests by name: only "the offline runner, end to end on recorded answers" may be red.
    - Why: R2. Nothing else runs the loop end to end on the 27 pages until T4.
12. **S7's scope and test.**
    - Where: slice 7 lines 29-31; architecture R6 (line 325).
    - Change: name `src/bench/run.ts` and `src/bench/score.ts` in R6 next to `src/stages/salesforcePdfTrial.ts`, all in the single S7 commit. The S7 report lists every chooser that forwards the schema and the one that deliberately does not (the explore wrapper). Add one assertion, with `llm` mocked, that the product chooser passes `jsonSchema` to `llm`.
    - Why: one revert must remove all of I6, and nothing tests the product forwarding today.
13. **Small items.**
    - a. Slice 4 test 3 (line 48): add the upload-file skill to the "exactly once / zero times" check. AC16 covers every loop skill except explore.
    - b. Slice 4 Files (line 26), the condition on deviation 5:
      - the upload-file scroll rule keeps "scroll with the heading's exact name" in words;
      - "Never put a value in fill" stays in general and fill-form;
      - agentExamples greps the three SKILL.md files and finds no `{"action"`.
    - c. Slice 8 T0 (line 10): re-run the AC18 grep and the AC16 fixture-word test on `git diff 6401d8e..HEAD -- src/agent skills`. S6 and S7 add rule text after S5's grep.
    - d. Slice 8 T2 (line 25): if any commit landed on `discovery/transitions` after S7, redo the revert check before T4: a clean apply, typecheck, and the Batch 2 test files.
    - e. Slice 1 line 37: use the price table in section 5.

## 7. Notes (not items)

- **A. How I read AC6.** Cassettes keep reply `content`. That predates this round and replay needs it. AC6 covers the new per-call fields and the results file. G5 will judge it that way.
- **B. Listed for the user at G5.**
  - Explore has no generated example block (deviation 1).
  - Explore's examples contain "Full name", a fixture field.
  - Both are deferred because explore's skill is held still for AC24.
- **C. I6 cost.** The flat, nullable schema makes every reply carry a null for every field of every allowed kind, so output tokens rise. T5 should quote output tokens before and after from the summary. With S7, `judgeReply` also drops nulls, so after-run validity is slightly more lenient than before-run validity. Say so in compare.md.

REVISE
