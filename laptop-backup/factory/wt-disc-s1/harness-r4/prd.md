# PRD: harness-r4, round 1 of research-driven harness improvements

- Source: `reports/Agentic harness design and optimization.md` (2026-12-06), section "Prioritised candidate changes".
- Repo: wt-disc-s1, `discovery/sprint1` at 6401d8e. Builders work in wt-disc-8 on `discovery/transitions`.
- Check-in mode: requirements. Stop here for the user's yes.
- The companion skills `to-prd` and `grill-me` are not installed. This PRD follows the Product Lead checklist. Where the user was not asked, assumptions are stated.

## 1. Problem

The harness already follows most of what the research recommends: compact tree with refs, change list, one action per turn, code-driven link clicks, twins, held-out sites. What it cannot do yet is **prove** that any further change helps. Four gaps stand out:

- The bench prints correct/total and token sums. It does not show:
  - what a run cost,
  - why a run failed (error class),
  - how often the model's reply was malformed,
  - whether a pass is repeatable.
- "Model variance on forms" is a feeling, not a tracked number. The basket counter overshoot is one live symptom.
- Nobody has checked whether a do-nothing agent scores on the 27 fixtures. 18 of them are must-fail twins, which a do-nothing agent may "win" for free.
- Comparing two harness versions is done by eye on totals, with no paired or clustered comparison.

Round 1 therefore builds the **instruments first** (Batch 1). It then makes a small set of **agent changes with measured or by-analogy evidence** (Batch 2), proved against a live baseline taken between the two batches.

## 2. Users

- **The team running the bench.** They read the scorecard to decide whether a change helped.
- **The Foreman, Tester and reviewers of later rounds.** They need cost, error and consistency numbers to accept or reject Tier B items.
- **Indirectly, product users** of the general agent and the form skills, through the Batch 2 behaviour changes.

## 3. Chosen items

| Item | Report # | What | Evidence strength (report's label) | Batch |
|---|---|---|---|---|
| I1 | A1 | Per-turn and per-run cost and error log on the bench scorecard | Moderate: practice in measured studies, not an ablation | 1 |
| I2 | A2 | Null-agent run and paired twin scoring | Strong for the baseline (measured, 38% do-nothing pass on tau-bench). Pair scoring is inference | 1 |
| I3 | A3 | pass^k, per-task flip rate, paired and clustered comparison of two runs | Strong: measured (tau-bench) plus method paper | 1 |
| I4 | A5 | Specific error text on the first invalid or failed action, plus one worked example per action kind | Moderate: measured by analogy (SWE-agent 90.5% to 57.2%); internal eval for examples (72% to 90%) | 2 |
| I5 | A6 | Mistake-proof form actions: a repeat-click-to-target action for counters and steppers, one action that fills every planned field, and an audit of the action list for overlaps | Strong for pruning, moderate for composites (AgentOccam measured; fill-form composites are documented behaviour) | 2 |
| I6 | A4 | Schema-enforced replies for the single JSON action, keeping the existing normaliser. **Conditional**: only if the go/no-go in AC14 says go | Moderate: vendor-measured (100% vs under 40%), plus measured-by-analogy leniency (Aider 9x) | 2 |

Why this set:
- I1 to I3 are measurement items with the strongest evidence. They are low effort, and every other item needs them.
- I4 and I5 aim at the known weak spots, forms and counter overshoot.
  - Recorded cassettes show 38 single-field `fill` calls across the 27 tasks. A composite fill has room to cut turns.
- I6 is gated on numbers. The 27 cassettes hold 173 recorded replies with 0 unparseable. Cassettes only keep good first repeats, so that count is biased, but schema enforcement must still earn its place from live data.

## 4. Batching (cassette rule)

`agentFingerprint()` (src/bench/cassette.ts) hashes only `skills/*/SKILL.md`, `src/agent/*.ts` and `src/agent/skills/*.ts`. Any change there stales all 27 cassettes and costs one live re-record of about 17 minutes.

- **Batch 1: I1, I2, I3.**
  - Allowed paths: `src/bench/**`, `src/llm/**` and `tests/**` only. It must not change the agent fingerprint.
  - `src/agent/actions.ts` may be imported, for example to check reply validity against `agentAction`. It may not be edited.
- **Checkpoint between batches:**
  - a live baseline run on the Batch 1 commit (AC13),
  - the I6 go/no-go decision (AC14).
- **Batch 2: I4, I5, I6 (if go).**
  - These are all the `src/agent/**` and `skills/**` edits of this round, plus any `src/llm/**` support they need.
  - All of Batch 2 lands before the single re-record (AC22).

## 5. Acceptance criteria

All offline criteria run with `npm run bench` (no model keys in the process) or `npm test`. Live criteria use the existing `.env` Azure settings unchanged, and the Tester runs them only with the user's go-ahead.

### Batch 1: instruments (no fingerprint change)

**I1: cost and error log**

- **AC1.** For every model call in a live bench run, the results file `runs/bench/<ts>.json` stores these fields per repeat:
  - input tokens,
  - output tokens,
  - cache-read tokens (`n/a` when the provider does not report them),
  - latency in ms,
  - finish reason,
  - whether the reply was valid: it parses with `agentAction` **and** its kind is in the active skill's tool list. Loop-only refusals (plan-first, empty plan) are not counted as invalid here,
  - the reply's action kind (or `invalid`).

  A unit test with a stubbed `llm` result proves each field is filled, including cache-read tokens read from the Azure usage block.
- **AC2.** Every repeat that did not end as expected carries exactly one error class from this list:
  - `invalid_reply` (three invalid replies)
  - `provider` (the model call threw)
  - `timeout` (repeat time limit)
  - `turn_cap`
  - `environment` (page or browser error)
  - `wrong_verdict` (ran to a verdict, but the wrong one)
  - `asked_unscripted` (asked a question the task did not script)
  - `stuck_stopped` (a stuck card the scripted person answered with stop)
  - `no_recording` / `stale` (bench-only, offline)
  - `unclassified` (a real unknown)

  A unit test maps one synthetic trial ending to each class. Any `unclassified` count is printed as "harness bug to investigate".
- **AC3.** Each results file records:
  - model id,
  - harness commit and dirty flag,
  - prompt version, which is the agent fingerprint.

  The comparison in AC11 prints both fingerprints and both commits as labels. Different fingerprints are expected (Batch 2 changes the agent) and never block it. It warns, without refusing, when the model id differs, since a model can change silently under a fixed name.
- **AC4.** Under the task table, the bench prints a summary of:
  - total tokens split into input, output and cache-read,
  - estimated cost,
  - cost per correct repeat,
  - the count of each error class,
  - the invalid-reply rate per action kind.

  Cost comes from a per-model price table in code that carries its source date. A model missing from the table prints cost as `n/a`, never 0.
- **AC5.** Cassettes recorded after this batch store the per-call fields from AC1 as optional fields. Older cassettes still load and replay.
  - An offline run on the existing cassettes shows the fields that are missing from them as `n/a`.
  - The offline result stays 81/81.
- **AC6.** The results file and the cassettes hold counts and short notes only: no prompt text, page text or typed values. A unit test scans a results file from a stubbed run for the stubbed prompt's text and finds none.

**I2: null agent and paired twin scoring**

- **AC7.** `npm run bench -- --null` runs all 27 fixture tasks offline with a fixed chooser.
  - The chooser answers every model call with `{"action":"done"}` and makes no model call.
  - It prints the normal table, labelled "null agent".
  - It writes a results file with `mode` marked as null, which is never used as the "previous scorecard" for a real run.
- **AC8.** The bench prints a **pairs** line: `pairs k/18`. A pair is a base task with one of its twins. It scores only when every repeat of the base task ended `passed` **and** every repeat of the twin ended `failed`.
  - The pair list is derived from `twinOf` in tasks.ts, never hand-written.
  - A unit test on synthetic rows covers both sides: base passed with twin passed scores 0, and base failed with twin failed scores 0.
- **AC9.** The null-agent run scores **0/18 pairs and 0 false passes**.
  - It also prints the list of single tasks the null agent got "right". Expect `wall` and several twins.
  - That list is saved in the results file as a finding. It is not hidden or treated as an error.
  - If the null agent scores any pair, the run exits non-zero and names the pair.

**I3: consistency and paired comparison**

- **AC10.** For a run with k ≥ 2 repeats, the bench prints:
  - per-task pass^k (all k repeats correct),
  - per-task flip (repeats disagree on outcome),
  - totals: tasks all-correct out of tasks run, and the flipping task count.

  Offline runs label these "replay (deterministic)". Unit tests on synthetic repeats check the numbers.
- **AC11.** `npm run bench -- --compare <fileA> <fileB>` compares two saved results files of the same task set.
  - It prints per-task paired differences in correct rate.
  - It prints the mean difference and a standard error clustered by **twin family** (a base task plus all its twins counts as one cluster).
  - It also prints the naive standard error beside the clustered one.
  - It refuses with a clear message when either file is a null run or when the task sets differ.
  - Unit tests: a synthetic pair of results gives a known mean and clustered SE, and two identical files give 0 difference.
- **AC12. Batch 1 gate.**
  - The agent fingerprint printed by the bench is identical before and after Batch 1.
  - A normal offline run still reads 81/81, 0 stale, 0 false passes, **18/18 pairs**, exit code 0.
  - `npm test` and `npm run typecheck` pass.

### Checkpoint between batches

- **AC13. Live baseline.** One live run with k repeats (default 3) over the 27 fixture tasks on the Batch 1 commit. The saved file is named in `.factory/harness-r4/` as **the "before"** for AC23.
  - Explore Greenleaf and Northwind are each run once, and their screens, transitions, duplicates, calls and time are noted.
  - Expect about 50 minutes for the fixtures plus about 5 minutes for the two explores.
- **AC14. I6 go/no-go,** read from the AC13 baseline's AC4 summary.
  - **Go** if either:
    - at least one repeat ended in class `invalid_reply`, or
    - the invalid-reply rate is 2% or more of all calls.
  - Otherwise, I6 moves to "later" with the measured rate written down.
  - The decision and the numbers are written to `.factory/harness-r4/` before Batch 2 starts.

### Batch 2: agent changes (one re-record)

**I4: error text and worked examples**

- **AC15.** On the first invalid or failed action, the next prompt's feedback names what was wrong and what is allowed:
  - **(a) Unlisted kind:** it names the kind and lists the kinds this skill allows.
  - **(b) Schema error:** it names the field and gives the expected shape for that kind, taken from the same source as the prompt's action list.
  - **(c) Not found:** no visible control has that role and name. It says so and gives the role and name tried.
  - **(d) Ambiguous:** it says how many controls share the name and that `nth` is needed.

  Unit tests cover all four, and each runs on a fixture page or a stub.
- **AC16.** The prompt holds exactly one worked example for each action kind the active skill lists, and no example for kinds it does not list.
  - A unit test parses every example with `agentAction` and checks it succeeds.
  - A unit test asserts that no example contains a value or name from a fixture page or task goal, such as "Canada", "backpack", "Texas", "302017" or "Greenleaf". Examples must be generic: general behaviour only.

**I5: mistake-proof form actions**

- **AC17. Repeat-click to a target.** One action names a control and the target the page should show. Code then clicks, re-reads the page after each click, and:
  - stops as soon as the target shows (it never clicks past it),
  - stops and reports "the click changed nothing" when a click leaves the page unchanged,
  - stops at a fixed cap and reports it.

  Unit or fixture tests cover target reached, a dead control, and the cap.
- **AC18. Basket outcomes.**
  - `basket` ends `passed` in every repeat of the AC23 live run.
  - `basket-dead` ends `failed` in every repeat. No false pass.
  - No code names the basket page, its labels or "3 items" (a review check plus grep).
- **AC19. Fill every planned field.**
  - One action makes code fill every planned, not-yet-filled field that is visible on the current screen, in plan order, with code-made values as today.
  - It stops early, and reports which fields are left, if a fill fails or the screen reveals new fields.
  - It never clicks a submit or continue control.
  - A fixture test on the `intake` page shows all planned fields filled from one action and no submit clicked.
- **AC20. Action-list audit.**
  - `.factory/harness-r4/action-audit.md` lists every action kind, which skills allow it, and any overlap found, for example `fill` vs the new composite, or `submit` vs `click`.
  - A kind is removed only if no fixture task's live run needs it. Each removal is named there with its reason. Removing nothing is an allowed outcome.

**I6: schema-enforced replies (only if AC14 says go)**

- **AC21.** Live model calls from the agent loop send a JSON schema for the active skill's allowed action kinds.
  - The existing zod normaliser still parses every reply.
  - If the provider rejects the schema, the call falls back to plain JSON mode within the same run and logs `schema_fallback` once. No environment or Azure change is needed.
  - Unit tests with a stubbed provider cover both cases: schema accepted, and schema rejected followed by the fallback.

**Batch 2 gates**

- **AC22. One re-record.**
  - All Batch 2 items are merged into the build branch before recording.
  - Then one `npm run bench -- --live --record` covers all 27 fixtures.
  - A targeted `--only` re-record is allowed only for tasks whose recording was not saved (the "recording not saved" log line). Each one is named in `.factory/harness-r4/`.
  - Afterwards an offline run reads 81/81, 0 stale, 0 false passes, 18/18 pairs.
  - The null-agent run still scores 0/18 pairs and 0 false passes.
- **AC23. Proved against the baseline.**
  - A live run with the same k as AC13 on the Batch 2 commit, compared with `--compare` against the AC13 file. The comparison is saved in `.factory/harness-r4/`.
  - Required results:
    - **0 false passes**,
    - the clustered mean difference in correct rate is not below 0 by more than one clustered SE,
    - the flipping task count is not higher than in the baseline,
    - total model calls over the 8 passed-expected fixtures go down.
  - Any task that got worse is listed by name.
- **AC24. Explore does not regress.**
  - Both sites are no worse than their AC13 run on screens, transitions and duplicates. For reference, the last known numbers are Greenleaf 13/13 and 15/18, and Northwind (held out, not tuned) 13/14 and 13/16.
  - Greenleaf places exactly one new fixture order.
  - Calls and time are reported for both sites.
  - If a site misses, it gets one rerun. Two misses in a row is a regression.
- **AC25.** `npm test` and `npm run typecheck` pass on the Batch 2 commit.
  - No new environment variable, Azure setting or main-branch change was needed for any criterion.
  - No commit carries a Co-Authored-By line.

## 6. Out of scope, later

| Item | Report strength | Why not now |
|---|---|---|
| A7 structure-only state signature | Moderate, mobile only | Conflicts with the 2026-12-05 decision to keep the 3-token shape minimum: loosening it could merge a soft "Page not found" into a record template and hide a broken link. The only thin-sibling duplicate seen is on Northwind, which is held out and must not be tuned on. See Q1. |
| A8 keep the compact tree and change list, no raw HTML or full history | Strong | Already the design. Kept as a constraint (section 7), not a work item. |
| A9 static-first prompt order and cache-read share | Moderate, company-measured | The prompt in loop.ts already puts the tree last. The gain depends on the static prefix exceeding the provider's caching minimum, which is unmeasured until I1 logs cache-read share. Revisit with AC13 data. |
| B1 extended final-button hold for revealed required fields | Weak | Speculative. Its risk is blocking optional fields. Needs I1's error classes to show the problem first. |
| B2 drop or code-generate the plan step | Weak | One older-model study. I4 and I6 tackle malformed replies with less risk. |
| B3 independent validator on "done" | Weak to moderate | Adds a judge with its own false verdicts. Deterministic checks stay first. |
| B4 function-level notes and a feature layer for suggested tests | Moderate format, weak test quality | High effort with more model calls per state. It is not a weak spot named today. |
| B5 frontier policy with no model call per step | Moderate, mobile | Explore is already 8 to 14 calls. Low marginal value this round. |
| B6 cache and replay known paths | Weak, vendor claims only | High risk of false passes from stale replays. It needs I2 checks in place first. |
| B7 pattern-based stuck detection | Weak, docs only | Fixed thresholds stop legitimate repetition. No ablation exists. |
| B8 escalate hard steps to a stronger model | Weak | No measured router exists, and it breaks prompt caching. |
| B9 invalid-input test suggestions | Weak, snippet level | Under 23% bug-finding in the one source. |
| B10 automated prompt optimisation | Weak, no replication | Overfits 27 fixtures. Needs I1 to I3 first. |
| Trajectory or workflow memory | Not recommended | Gains vanished against a budget-matched baseline. |
| Screenshots on every step | Not recommended | Untested for small models, at about 700 tokens per step. |
| Retry-until-pass on verdict disagreement | Not recommended | Hides the inconsistency a verdict tool must report. |
| A cost and error dashboard in the web app | n/a | This round puts the numbers in the bench scorecard and results file only. See Q3. |
| Run summary sentence mentioning broken links | Not a report candidate | A known weak spot, but outside this research. It lives in src/explore (outside the fingerprint), so it can be its own small ticket at any time. |
| Changing the 27 fixtures, the twins or their checks | n/a | The instruments must measure the current set. Any fixture change would break the AC13 to AC23 comparison. |

## 7. Constraints

- **General behaviour only:**
  - no site-specific code,
  - no fixture names in prompts or examples (AC16, AC18).
- **Observation design stays (A8):** compact tree with refs and the change list. No raw HTML, no full history, no screenshots per step.
- **No live systems beyond the bench:**
  - no Azure or environment changes,
  - no second Salesforce user,
  - no main-branch changes,
  - no push.
  - Live bench runs only with the user's go-ahead.
- **Privacy:** logs carry counts and short notes only (AC6). Secrets stay redacted as today.
- **Models:** Product Lead, Architect, Tech Lead and Security on Opus. Developers and Tester on Sonnet. No Fable.
- **Commits:** no Co-Authored-By or Claude attribution lines.

## 8. Open questions (each with a recommended default)

1. **A7 thin-sibling grouping vs the recorded decision to keep the 3-token minimum.**
   - Default: **defer to round 2.**
   - If wanted now, tune it only on a new thin-sibling page added to Greenleaf (not Northwind), together with a soft-404 page that must not merge.
2. **Repeats k for the live before and after runs (AC13, AC23).** No source gives a rule.
   - Default: **k = 3.** That is about 50 minutes per live fixture run, two runs in this round, plus the 17-minute re-record.
3. **Scope of the cost and error log.**
   - Default: **bench scorecard and results file only.**
   - A web-app dashboard and logging for product (non-bench) runs follow in a later round, using the same fields.

## 9. Assumptions

- The Azure call path is the `/openai/v1/` endpoint with no api-version setting, so a JSON-schema response format needs no environment change. If the deployment rejects it, AC21's fallback applies.
- The 27 fixture tasks are 8 passed-expected, 18 twins (failed-expected) and 1 waiting (`wall`).
