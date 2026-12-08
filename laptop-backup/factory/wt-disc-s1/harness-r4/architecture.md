# Architecture: harness-r4 (round 1)

- PRD: `.factory/harness-r4/prd.md` (approved). Settings: `.factory/harness-r4/settings.md`.
- Base: `discovery/sprint1` at 6401d8e. Builders work in `wt-disc-8` on `discovery/transitions`.
- Order (coordinator change, 2026-12-06): **build both batches completely, unit tests only, no live runs**. Then one test phase: baseline, I6 gate, audit, re-record, after-run, compare.

## 0. Order of work

| Step | What | Live model calls |
|---|---|---|
| S1 | cost and error log (I1) | no |
| S2 | null agent and pairs (I2) | no |
| S3 | pass^k, flip, `--compare` (I3) + **Batch 1 gate (AC12)** | no (offline bench only) |
| S4 | error text and worked examples (I4) | no |
| S5 | `click_until` stepper action (I5, AC17/AC18 code part) | no |
| S6 | `fill_all` action (I5, AC19) | no |
| S7 | schema-enforced replies (I6, AC21), **its own commit, last** | no |
| T1 | baseline ("before") on the Batch 1 tree, see section 6 | yes, user go-ahead |
| T2 | I6 go/no-go (AC14) from T1; revert the S7 commit if no-go | no |
| T3 | action-list audit (AC20) from T1 data | no |
| T4 | one re-record on the final wt-disc-8 tip (AC22) | yes |
| T5 | offline gate, null gate, after-run, `--compare`, explores (AC22 to AC25) | yes |

The test phase brief for the Tester is `slices/8-test-phase.md`.

- Every commit S1..S3 touches only `src/bench/**`, `src/llm/**`, `tests/**`. The agent fingerprint is unchanged through S3 (AC12 proves it).
- From S4 on, all 27 cassettes are stale. `npm run bench` (offline) will exit 3 until T4. Developers in S4..S7 must not treat that as a failure, and must not re-record.
- Tests: `npx vitest run tests/<file>.test.ts`, one file at a time. Never the whole suite in parallel (agentWander and exploreCases flake under load). `npm run typecheck` once per slice.

## 1. Reuse list (reuse before write)

| Need | Reuse | Where |
|---|---|---|
| Per-task scoring, totals, exit code | `scoreTask`, `totals`, `isCorrect`, `isFalsePass`, `isUnreached`, `exitCode` | src/bench/score.ts |
| Results file write/read, previous scorecard | `saveResult`, `readScorecard`, `BenchResult`, `TaskRow` | src/bench/results.ts |
| Agent fingerprint (AC3, AC12) | `agentFingerprint()` (already computed in runBench, just not saved) | src/bench/cassette.ts |
| Cassette replay, recording | `replayer`, `saveCassette`, `Recorded`, `worthRecording` | src/bench/cassette.ts, run.ts |
| Live chooser | `liveChooser` (extend, do not duplicate) | src/bench/run.ts |
| Repeat loop, outcome, timeout, stuck answers | `runOnce` | src/bench/run.ts |
| Twin relation (pairs, clusters) | `Task.twinOf`, copied to `TaskRow.twinOf` by `row()` | src/bench/tasks.ts, run.ts |
| Reply validity (AC1) | `agentAction.safeParse` (import only in Batch 1) | src/agent/actions.ts |
| Skill tool list and turn cap (AC1, AC2) | `skillFor(kind).tools`, `.maxTurns` (import only in Batch 1) | src/agent/skills.ts |
| Model call, usage, finish reason | `llm()`, `LlmResult.finishReason`, Azure usage parsing | src/llm/client.ts, azureOpenAI.ts |
| Model id dimension | `cacheModelDimension("main")` (gives `azure:main`, see risk R1) | src/llm/client.ts |
| Kind descriptions for error text and examples | `actionHelp`, `actionKinds`, `describeActions` | src/agent/actions.ts |
| Ambiguous-name feedback (AC15d) | the existing `count > 1` branch, loop.ts:470-471 | src/agent/loop.ts |
| Not-found feedback (AC15c) | `noUniqueTarget(role, name)` | src/agent/guards.ts |
| Did-a-click-change-anything (AC17) | `clickEffect(page, target)`, `effectNow(page, container)` | src/agent/guards.ts |
| Click safety for the stepper | the existing click branch guards: `purchaseGuard`, `clickRefused`, `assertLinkInOrigin`, `keepOpen`, `submitsForm` | src/agent/loop.ts:489-525 |
| Code-made field values (AC19) | the single-field fill/select/check body in `fillFormHandler.act`, `next()`, `done(p)`, `keyOf`, `pageFieldValue` | src/agent/skills/fillForm.ts:462-519 |
| Change handler that submits by itself (AC19 safety) | `holdSubmit(url, target, name, testSiteHost)` | src/agent/purchaseGuard.ts |
| Skill rule labels | `(Backed by: ...)` / `(No deterministic check.)` convention, `unlabeledRules`, `backedByNames` | src/agent/skills.ts, tests/agentSkills.test.ts |
| JSON mode on Azure | `body.response_format = { type: "json_object" }` | src/llm/azureOpenAI.ts:152 |

No new dependency. No new config or environment variable. Fixed values (stepper cap, price table) are constants in code.

## 2. Interfaces

### 2.1 Per-call log and error class (I1, S1)

```ts
// src/bench/score.ts
export type ErrorClass =
  | "invalid_reply" | "provider" | "timeout" | "turn_cap" | "environment" | "wrong_verdict"
  | "asked_unscripted" | "stuck_stopped" | "no_recording" | "stale" | "unclassified";

/** One model call. null = not reported (printed "n/a"). Counts only: never prompt, page or typed text. */
export type CallLog = {
  in: number | null; out: number | null; cacheRead: number | null;
  ms: number | null; finish: string | null;
  valid: boolean;              // parses with agentAction AND kind in the skill's tools (+ "ask")
  kind: string;                // the action kind, or "invalid"
};

export type Repeat = { /* existing fields unchanged: outcome, calls, tokens, turns, questions, ms, note */
  log?: CallLog[];             // new, optional (old files have none)
  error?: ErrorClass;          // new: set only when outcome !== expected
};

/** What runOnce saw at the end of a repeat, besides the outcome. */
export type Ending = {
  outcome: Outcome; observed: string;  // observed = the short note runOnce already keeps
  providerThrew: boolean;  // the chooser's llm() call threw
  timedOut: boolean;       // runOnce's "Timed out." branch
  turnCap: boolean;        // turns >= skillFor(kind).maxTurns
  stuckStopped: boolean;   // runOnce answered a "stuck" question with the task's scripted stop
};
export function errorClass(expected: Expected, e: Ending): ErrorClass | undefined;
export function judgeReply(reply: unknown, tools: readonly string[], refs: boolean): { valid: boolean; kind: string };
```

`errorClass` rules, first match wins; `undefined` when `outcome === expected`:
1. `no_recording`, `stale`, `asked_unscripted` -> the same name.
2. `providerThrew` -> `provider`.
3. `timedOut` -> `timeout`.
4. `observed` matches `/three invalid actions/` -> `invalid_reply` (text from `InvalidReplies` in guards.ts; S4 must keep that sentence).
5. `turnCap` -> `turn_cap`.
6. `stuckStopped` -> `stuck_stopped`.
7. outcome `error` -> `environment`. Outcome `inconclusive` whose observed matches a browser failure (`/Target (page|closed)|browser has been closed|net::ERR_|Navigation failed|has been closed/i`) -> `environment`.
8. outcome `passed`, `failed`, `waiting`, `inconclusive` -> `wrong_verdict` (it ran to a verdict).
9. anything else -> `unclassified`.

`judgeReply`: `refs = false`: valid when `agentAction.safeParse(reply).success` and kind is `"ask"` or in `tools`; loop-only refusals (plan-first, empty plan) are not checked here. `refs = true` (explore, whose replies name a `ref` that `src/explore/run.ts` rewrites before the loop parses): valid when `reply` is an object whose string `action` is `"ask"` or in `tools`. `kind` is the action string when valid, else `"invalid"`.

Tools per task: `skillFor(task.kind ?? "general").tools`. All 27 fixtures are `general`.

### 2.2 Chooser state (S1, S2)

```ts
// src/bench/run.ts and cassette.ts: one shape for live, replay and null
type ChooserState = { calls: number; tokens: number; missing: boolean; pastEnd: boolean; threw: boolean; log: CallLog[] };
function liveChooser(tools: readonly string[], refs: boolean, record?: Recorded[]): Chooser;
export function replayer(cassette: Cassette | null, tools: readonly string[], refs: boolean): Chooser;
function nullChooser(): Chooser;   // S2: always {"action":"done"}, never calls llm, log kind "done"
```

### 2.3 Usage from the provider (S1)

```ts
// src/llm/azureOpenAI.ts
export interface AzureOpenAIUsage { promptTokens; completionTokens; totalTokens; reasoningTokens?; cachedTokens?: number } // usage.prompt_tokens_details.cached_tokens
export interface AzureOpenAIResult { /* existing */ model?: string }  // data.model: the real model behind the deployment
// src/llm/client.ts
export type LlmResult = GeminiResult & { finishReason?: string; refusal?: string | null; model?: string;
  usage: GeminiResult["usage"] & { cachedTokens?: number } };
```

Gemini and Claude are not changed: their `cachedTokens` stays undefined, which prints `n/a`.

### 2.4 Cassette (S1)

```ts
export type Recorded = { content: string; tokens: number; in?: number; out?: number; cacheRead?: number; ms?: number; finish?: string };
```

Old cassettes load unchanged. `hash`, `agent` and `isStale` are not touched.

### 2.5 Results file (S1, S2, S3)

```ts
export type BenchResult = {
  version: 1;                                  // unchanged: every new field is optional
  mode: "offline" | "live" | "null";           // S2 adds "null"
  /* existing: startedAt, finishedAt, commit, dirty, repeats, model, totals, tasks */
  agent?: string;                              // S1: agentFingerprint() at run time (AC3)
  modelSeen?: string[];                        // S1: distinct LlmResult.model values seen live
  summary?: Summary;                           // S1 (AC4)
  pairs?: { scored: number; total: number; list: { base: string; twin: string; scored: boolean }[] }; // S2
  nullFinding?: string[];                      // S2: task ids the null agent got "right" (AC9)
};
export type Summary = {
  tokens: { in: number | null; out: number | null; cacheRead: number | null };
  cost: number | null; costPerCorrect: number | null; priceSource: string | null;
  errors: Partial<Record<ErrorClass, number>>;
  invalidRate: Record<string, { calls: number; invalid: number }>;   // per action kind; "invalid" counts under the kind tried when known, else "unknown"
  invalidShare: number | null;                                     // invalid calls / all calls (AC14)
};
```

`TaskScore` gains (S3): `allCorrect: boolean` (k >= 2 and every repeat correct) and `flip: boolean` (repeats end in more than one outcome). `totals()` gains `allCorrect`, `flipping`.

`readScorecard` skips `mode === "null"` files for both `latest` and `previous` (AC7).

Price table (S1), a constant in score.ts:

```ts
/** USD per 1M tokens. Source: <provider price page>, read <date>. A model not listed prints cost n/a. */
export const PRICES: { source: string; models: Record<string, { in: number; cachedIn: number; out: number }> };
```

Keyed by the provider's own model id (`LlmResult.model`), matched by the **longest** prefix, not by the deployment name `azure:main`. Contents fixed by the Product Lead (review arch-r1 section 5): `gpt-5-mini` at $0.25 in / $0.25 cached in / $2.00 out per 1M (OpenAI list price via research/discovery-research/models.md, read 2026-12-05; Azure price not confirmed; cached input billed at full input price, so cost is an upper bound), optionally `gpt-4.1-mini` at $0.40 / $0.40 / $1.60. Nothing else. Cost = (in - cacheRead) * in + cacheRead * cachedIn + out * out, per 1M; `out` already includes reasoning tokens.

### 2.6 Pairs (S2)

```ts
export function pairs(rows: Pick<TaskRow, "id" | "twinOf" | "ran" | "repeats">[]): NonNullable<BenchResult["pairs"]>;
```

A pair = a run row with `twinOf` and its run base row. It scores only when the base has at least one repeat and every base repeat is `passed`, and every twin repeat is `failed`. `total` = number of run twin rows (18 for the fixtures).

### 2.7 `--null` (S2)

- `npm run bench -- --null`. `BenchOptions.mode` gains `"null"`. Keys are stripped as offline. Cassettes are not read. Tasks with `mode: "live" | "never"` are skipped as offline does.
- Exit: non-zero (4) when any pair scores, naming the pairs; 2 for any false pass (existing rule).

### 2.8 `--compare <fileA> <fileB>` (S3)

```ts
// src/bench/score.ts (pure)
export type Comparison = {
  rows: { id: string; a: number; b: number; diff: number }[];   // correct rate per task, b - a
  mean: number; seClustered: number; seNaive: number; clusters: number;
  labels: { a: { commit: string; agent: string; model: string }; b: { ... } };   // model label = modelSeen joined, or "unknown"
  warnings: string[];                                          // modelSeen differs (both present), else model differs
  flipping: { a: number; b: number };                          // tasks whose repeats disagree (AC23)
  passedCalls: { a: number; b: number; n: number };            // sum of mean calls over expected-passed tasks (AC23); printed as "calls over N passed-expected tasks", N must be 8
};
export function compare(a: BenchResult, b: BenchResult): Comparison | { refused: string };
```

- Reads only `tasks[].id`, `expected`, `twinOf`, `ran`, `repeats[].outcome`, `repeats[].calls` and the top-level `mode`, `commit`, `model`, `modelSeen?`, `agent?`. Every field except `modelSeen` and `agent` exists in any v1 file since sprint1, so a file from a bare 6401d8e bench also compares (labels print `unknown`).
- Model warning (AC3): when both files have `modelSeen`, warn when the sorted lists differ; only when either lacks it, compare `model`. A live run's `model` is always `azure:main`, so `model` alone can never catch a silent swap.
- Rate per task = repeats whose `outcome === expected` / repeats. Cluster = `twinOf ?? id`.
- Naive SE = sample SD of the diffs / sqrt(n). Clustered SE = sqrt(G/(G-1) * sum over clusters of (sum of (d_i - mean))^2) / n. Both 0 when n < 2 or G < 2.
- Refuses when either file has `mode === "null"`, or when the sets of run task ids differ.
- No cli process starts a browser for `--compare`: it reads, prints and exits 0.

### 2.9 Stepper action (S5)

```ts
z.object({ action: z.literal("click_until"), ...control, shows: z.string().trim().min(1).max(120) })
// actionHelp: 'click_until (role, name, shows: the text the page should show; code clicks the control until it shows, never past it)'
// targetKinds gains "click_until"
const clickUntilCap = 20; // fixed, in loop.ts
```

Lives in loop.ts as a variant of the click branch, so it gets every click guard. Before each click it reads the page text; it stops when `shows` is there as a whole phrase. After a click whose effect was seen, the screen settles (`settlePage(page, true)` / `waitForScreenSettle`) before the next `shows` check, so a counter that updates late is not clicked past its target. A click whose `effectNow` digest equals the one before -> stop, `ctx.didNotResolve('Clicking "<name>" changed nothing, so it stopped after N clicks.')`. Cap -> stop and say so. Each click is emitted as a `click` event. The action line is `Clicked <name>` so the general skill's proof tracking counts it. Allowed only by the general skill.

### 2.10 Fill-every-planned-field action (S6)

```ts
z.object({ action: z.literal("fill_all") })
// actionHelp: 'fill_all (code fills every planned field on this screen that is not filled yet, in plan order; it never submits)'
// NOT in targetKinds: the loop hands it to handler.act with no target
```

In `fillFormHandler.act` (shared by fill-form and general through `base.act`; explore's plan-fill path also calls `base.act`, explore.ts:488, so the extraction reaches explore). The existing single-field body becomes one inner function used by both `fill`/`select`/`check` and `fill_all` (no copy). Per planned field, in plan order, skipping `done(p)`:
- Skipped and named as left wherever a single fill would be refused: not unique-visible, behind an open dialog (`modalScope`), not `isInteractable` (loop.ts:463-486).
- Typeable -> fill; native select -> select (code-made values as today). A checkbox or radio is ticked **only when the goal names it** (the whole-word goal test of fillForm.ts:475); every other tick is left for the model ("choose with check"). A custom list (`planned.kind !== "select"` with a combobox role) is left ("use select").
- Each field is wrapped in `holdSubmit` exactly as the loop does for a single fill (loop.ts:529-535), released in a `finally` before the next field's hold (pattern: explore.ts:485-491). A purchase hit stops at once.
- Stops early on a failed fill, a question (return "return" as today), a purchase hit, or when the visible-field count differs from the start (either direction) or `page.url()` changed.
- Never clicks, submits or presses Enter. Feedback: what was filled, what is left and why, then `next()`. Allowed by general and fill-form.

### 2.11 Schema-enforced replies (S7, conditional)

```ts
// src/agent/loop.ts
export type Choose = (prompt: string, schema?: object) => Promise<unknown>;
// loop calls choose(prompt, handler.explores ? undefined : actionJsonSchema([...skill.tools, "ask"]))
// and strips null-valued keys (recursively) from the reply before agentAction.safeParse
// src/agent/actions.ts
export function actionJsonSchema(tools: readonly string[]): object;  // ONE flat object (strict mode forbids an anyOf root): action enum + every field of every allowed kind, each nullable and required, additionalProperties false; built from actionSchemas, no new dependency
export function dropNulls(value: unknown): unknown;                // used by the loop and by the bench's judgeReply
// src/llm/client.ts
LlmOpts.jsonSchema?: object   // azure only; gemini and claude ignore it
// src/llm/azureOpenAI.ts
body.response_format = { type: "json_schema", json_schema: { name: "agent_action", strict: true, schema } } when jsonSchema is set
```

Fallback in `llm()` (client.ts): when Azure rejects the schema (HTTP 400 naming `response_format` or `json_schema`), set a module flag, log `schema_fallback` once, and retry the same call with plain `json_object`. Later calls in the process skip the schema. Choosers that forward the schema: `liveChooser` (src/bench/run.ts) and the product chooser in src/stages/salesforcePdfTrial.ts:88. The explore wrapper (src/explore/run.ts) is not changed: explore gets no schema.

## 3. Fingerprint map

Fingerprinted = `skills/*/SKILL.md`, `src/agent/*.ts`, `src/agent/skills/*.ts` (cassette.ts `agentFiles`). **F** marks a fingerprinted file.

| File | S1 | S2 | S3 | S4 | S5 | S6 | S7 |
|---|---|---|---|---|---|---|---|
| src/bench/score.ts | x | x | x | | | | x (judgeReply uses dropNulls) |
| src/bench/run.ts | x | x | | | | | x |
| src/bench/results.ts | x | x | x | | | | |
| src/bench/cassette.ts | x | | | | | | |
| src/bench/cli.ts | x | x | x | | | | |
| src/llm/azureOpenAI.ts | x | | | | | | x |
| src/llm/client.ts | x | | | | | | x |
| src/stages/salesforcePdfTrial.ts | | | | | | | x |
| **F** src/agent/actions.ts | import | | | x | x | x | x |
| **F** src/agent/loop.ts | | | | x | x | | x |
| **F** src/agent/guards.ts | | | | x (noUniqueTarget text only) | | | |
| **F** src/agent/skills.ts | import | | | | | | |
| **F** src/agent/skills/fillForm.ts | | | | | | x | |
| **F** skills/general/SKILL.md | | | | x | x | x | |
| **F** skills/fill-form/SKILL.md | | | | x | | x | |
| **F** skills/upload-file/SKILL.md | | | | x | | | |
| skills/explore/SKILL.md, src/agent/skills/explore.ts, general.ts, uploadFile.ts | | | | | | | |
| tests/*.test.ts (new files) | x | x | x | x | x | x | x |

- Batch 1 (S1..S3): fingerprint impact **none**. Imports of actions.ts and skills.ts only.
- Batch 2 (S4..S7): every slice changes the fingerprint. One re-record at T4 covers all of them.
- Explore's skill files and `src/explore/**` are untouched: no generated examples, no new kinds, no schema. AC24 compares explore before and after, and Northwind is held out.
- Loop-level changes still reach explore, because explore runs in the same loop and its skill uses `fillFormHandler` as its `base` (explore.ts:119) and calls `base.act` for plan fills (explore.ts:488): the S4 feedback text, the S6 single-field extraction, and the S7 `dropNulls` and `Choose` signature. S4, S6 and S7 therefore run the explore tests (`exploreCases`, `exploreRevealed`, `exploreRewrite`, `agentWander`, `agentWanderG1`), one file at a time.

## 4. Parallelism

- Batch 1: S1 -> S2 -> S3, sequential. All three edit score.ts, results.ts and cli.ts.
- Batch 2: S4 -> S5 -> S6 -> S7, sequential. All edit actions.ts; S4 creates the example table S5 and S6 must extend; S7 must be the last commit so it reverts cleanly.
- Nothing runs in parallel. Each slice is small; the merge risk of parallel work is larger than the time saved.

## 5. Tests that pin behaviour (run the related ones, one file at a time)

- Bench: tests/bench.test.ts.
- LLM: tests/azureOpenAI.test.ts, tests/llmClient.test.ts, tests/claudeProvider.test.ts.
- Agent (Batch 2): tests/agentSkills.test.ts, tests/agentGuards.test.ts, tests/agentReplay.test.ts, tests/generalAgent.test.ts, tests/formFillTrial.test.ts, tests/formFillReview.test.ts, tests/livePdfTrial.test.ts, tests/fillPrefilled.test.ts, tests/agentWall.test.ts, plus any file `grep -l` finds for the prompt line or feedback text being changed.
- Never edit `src/bench/pages.ts`, `src/bench/tasks.ts`, `src/bench/sites/**`, `src/bench/cassettes/**` or any check. Never weaken an existing test.

## 6. Baseline decision (the "before" run)

**Chosen: run the baseline on a kept branch `harness-r4-baseline` created at the S3 commit itself** (accepted, deviation 3, with the Product Lead's simplification). `discovery/transitions` started at 6401d8e and Batch 1 touches no fingerprinted file, so S3's tree is 6401d8e's agent plus the Batch 1 instruments, and the 27 cassettes stay valid. The before-file's `commit` is then the real Batch 1 commit, as AC13 says. The S7 commit is not included. `--compare` also tolerates a bare 6401d8e file (section 2.8), but the I6 gate (AC14) needs the invalid-reply rate and error classes, which only Batch 1 code records.

Live commands never use `npm run bench` (its script reads `.env` from the worktree, and neither worktree has one; do not copy it there). They call node directly with the established env file:

```sh
ENVF="C:/Users/Lakshya Soni/Documents/testbench/test-AI/.env"
BENCH() { node --env-file="$ENVF" --import tsx src/bench/cli.ts "$@"; }
# The 27 fixture ids, generated from tasks.ts (never hand-written); a bare --live would also run the 4 public-site tasks and both explores
IDS=$(npx tsx -e 'import("./src/bench/tasks.ts").then(m => console.log(m.tasks.filter(t => t.mode === "offline").map(t => t.id).join(",")))')
[ "$(echo "$IDS" | tr ',' '\n' | grep -c .)" -eq 27 ] || { echo "IDS is not the 27 fixture ids"; exit 1; }   # same command as every BENCH --live line
```

Tool shells keep no variables or functions between calls. So **every live command runs in one invocation together with this whole block**: the block, then the `BENCH --live ...` line, in the same command. The guard must sit in that same command: an empty `IDS` (`--only ""`) silently runs all 33 tasks, including the four public sites, and the `--only intake` pre-flight cannot catch that.

Commands for the Tester, in wt-disc-s1 (`<S3>` = the slice 3 commit on `discovery/transitions`):

```sh
git -C <wt-disc-s1> status --porcelain -- src skills tests   # must be empty (.factory/ is gitignored; untracked project-brain/ or s4-logs/ only set dirty: true, which is harmless)
git -C <wt-disc-s1> diff --stat 6401d8e <S3> -- . ":(exclude)src/bench" ":(exclude)src/llm" ":(exclude)tests"   # must be empty
git -C <wt-disc-s1> switch -c harness-r4-baseline <S3>
npm run bench                       # offline (no keys): 81/81, 0 stale, 18/18 pairs; printed fingerprint equals 6401d8e's
npm run bench -- --null             # 0/18 pairs, 0 false passes
# pre-flight and abort rule: slices/8-test-phase.md "Pre-flight"
BENCH --live --repeats 3 --only "$IDS"                           # user go-ahead: the AC13 "before" file
BENCH --live --only explore-greenleaf,explore-northwind          # explores, once each
git -C <wt-disc-s1> switch discovery/sprint1                     # afterwards
```

The branch is kept, never pushed and never merged. The "before" file path and the explore numbers go into `.factory/harness-r4/baseline.md`.

## 7. Test phase (after S7)

The full brief is `slices/8-test-phase.md`. In short:
1. T0 build gate: typecheck, every test file one at a time (only the named end-to-end case red), `--null`, and the AC18 grep and AC16 fixture-word test re-run over the whole Batch 2 diff.
2. T1 baseline as above, behind the pre-flight check.
3. T2 AC14: go if any repeat has `error: "invalid_reply"` or `summary.invalidShare >= 0.02` (denominator: the 27 fixture tasks only, because of `--only`). No-go: `git revert <S7>` in wt-disc-8 before T4. If any commit landed after S7, redo the revert check (clean apply, typecheck, Batch 2 test files). Write `.factory/harness-r4/i6-decision.md`.
4. T3 AC20: `.factory/harness-r4/action-audit.md` from the skills' `tools` and the T1 per-call `kind` counts. Kinds added this round are not removal candidates; nothing is removed from a skill no fixture runs (fill-form, upload-file); "no fixture needs it" is necessary, not sufficient; any removal needs the Product Lead's sign-off recorded in the audit first. Default: remove nothing. After T5, append the after-file's per-kind counts.
5. T4 AC22: the one full re-record is `--live --record --only <the 27 ids>` on the wt-disc-8 tip. AC22's restricted `--only` (tasks logged "recording not saved") is a separate, later step, each task named in `.factory/harness-r4/rerecord.md`. Then offline 81/81, 0 stale, 0 false passes, 18/18 pairs; `--null` 0/18; tests/bench.test.ts green.
6. T5 AC23 to AC25: `--live --repeats 3 --only <the 27 ids>`, `--compare <before> <after>` saved to `.factory/harness-r4/compare.md` with per-task `click_until`/`fill_all` counts, both explores, typecheck, full `npm test` (sequential). A missed criterion is reported as missed; no prompt tuning and no rerun to chase a number.

## 8. Risks

- R1. The deployment is named `main`, so `azure:main` hides the real model. S1 records Azure's `data.model`; the price table and the AC3 model warning use it. If Azure omits `model`, cost prints `n/a`.
- R2. During S4..S7 the offline bench is stale (exit 3), and the end-to-end case in tests/bench.test.ts (real cassettes) is red until T4 (accepted, deviation 4: only that case may be red; each slice report lists failing tests by name). As a cheap end-to-end smoke test, each Batch 2 slice runs `--null` and diffs per-task outcomes against the S3 gate's null run. A Batch 2 regression the null agent cannot show is still found late, at T4/T5.
- R3. AC16 "exactly one example per kind" collides with the examples already written inside SKILL.md rules (general, fill-form, upload-file). S4 removes those inline examples so the generated block is the only one. The explore skill keeps its own ref-style examples and gets no generated block (it is excluded from AC16, to protect AC24). Explore's examples still hold "Full name", a fixture field; deferred this round and listed for the user at G5. A test proves no `{"action"` is left in the three edited SKILL.md files.
- R4. AC18 needs the model to choose `click_until` for "raise to N". The playbook rule is generic ("to reach a number or text with a + / next control, use click_until with the text the page should show"). If the model still clicks one at a time, basket can still pass the old way. AC18 is judged on outcomes, but compare.md must say how basket got there: per-task `click_until` and `fill_all` counts from the after-file's per-call log, and whether basket reached its target through `click_until`. If not: "AC18 met on outcome; click_until not exercised live".
- R5. `fill_all` bypasses the loop's per-action `holdSubmit`; S6 must apply it per field. This is the main safety point of Batch 2.
- R6. S7 touches `src/stages/salesforcePdfTrial.ts`, `src/bench/run.ts` and `src/bench/score.ts`, outside the PRD's listed Batch 2 paths (accepted, deviation 2). The product chooser is needed for AC21 ("live model calls from the agent loop"); the bench files keep bench validity and forwarding in step with the loop. All of them sit in the single S7 commit, so one revert removes all of I6. A test with `llm` mocked proves the product chooser forwards `jsonSchema`. The S7 report lists every forwarding chooser and the one that does not (the explore wrapper).
- R7. AC23 "calls over the 8 passed-expected fixtures go down" may fail if `fill_all` is not chosen. It is reported as met or not met, exactly as measured: no prompt change and no rerun of the after-run to improve a number (one rerun only after an environment failure, with the reason written down). A miss is the user's call at G5.
- R8. Live runs must use `--only <the 27 fixture ids>`. A bare `--live` also runs the four public-site tasks and both explores, which breaks AC13's task set, adds 5 expected-passed tasks to AC23's calls, mixes public-site and explore replies into AC14's denominator, and sends traffic to real sites.
- R9. A live run with no model configured is worthless (2026-12-04: a record with no `.env` fell back to a keyless provider). Every live command uses the test-AI env file, and a pre-flight run aborts the phase if the first task logs 0 calls or `modelSeen` is empty.
- R10. I6 cost: the flat nullable schema makes every reply carry a null per field, so output tokens rise; compare.md quotes output tokens before and after. With S7, `judgeReply` also drops nulls, so after-run validity is slightly more lenient than before-run validity; compare.md says so.
