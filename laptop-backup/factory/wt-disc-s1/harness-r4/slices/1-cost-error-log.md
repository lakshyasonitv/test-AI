# Slice 1: cost and error log (I1)

- Batch 1. First slice. Runs alone (S2 and S3 edit the same files after it).
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions` (= 6401d8e).
- Read first: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` sections 2.1 to 2.5. PRD: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC1 to AC6.
- One commit. No Co-Authored-By or Claude lines in the message.

## Goal

Every model call in a bench run is logged (tokens, cache-read, latency, finish reason, valid or not, kind). Every repeat that did not end as expected carries one error class. The results file records the agent fingerprint and the real model id. The bench prints a cost and error summary under the table.

## Acceptance criteria owned

AC1, AC2, AC3 (the recording part; the compare labels are S3), AC4, AC5, AC6.

## Files you may touch

- `src/bench/score.ts`: `ErrorClass`, `CallLog`, `Ending`, `errorClass()`, `judgeReply()`, `PRICES`, `summary()`. `Repeat` gains optional `log` and `error`.
- `src/bench/run.ts`: `liveChooser(tools, refs, record?)` fills `state.log` and `state.threw`; `runOnce` builds the `Ending` and sets `rep.error`; `runBench` saves `agent`, `modelSeen`, `summary`.
- `src/bench/cassette.ts`: `Recorded` gains optional `in, out, cacheRead, ms, finish`; `replayer(cassette, tools, refs)` fills `state.log` (missing fields -> null; `valid`/`kind` computed from `content` with `judgeReply`).
- `src/bench/results.ts`: `BenchResult` gains optional `agent`, `modelSeen`, `summary`.
- `src/bench/cli.ts`: print the summary block under the table.
- `src/llm/azureOpenAI.ts`: `usage.cachedTokens` from `u.prompt_tokens_details?.cached_tokens`; result `model` from `data.model`.
- `src/llm/client.ts`: `LlmResult` type only (section 2.3). No behaviour change in `llm()`.
- New test file `tests/benchCost.test.ts`. Extend `tests/azureOpenAI.test.ts` only by adding cases.

## Interfaces to honour

Exactly the shapes in architecture.md 2.1 to 2.5. In short:

- `CallLog = { in, out, cacheRead, ms, finish: number|string|null; valid: boolean; kind: string }`.
- `judgeReply(reply, tools, refs)`: `refs=false` -> `agentAction.safeParse(reply).success` and kind is `"ask"` or in `tools`. `refs=true` (explore tasks) -> an object with a string `action` that is `"ask"` or in `tools`. Invalid -> `kind: "invalid"`.
- Tools: `skillFor(task.kind ?? "general").tools`; `refs = task.kind === "explore"`. Import `skillFor` from `src/agent/skills.ts` and `agentAction` from `src/agent/actions.ts`. Do not edit either file.
- `errorClass(expected, ending)`: the nine ordered rules in architecture.md 2.1. Rule 4 matches `/three invalid actions/` in the repeat's note.
- `Ending` flags come from: `chooser.state.threw` (set in `liveChooser`'s catch, then rethrow), the existing "Timed out." branch, `turns >= skillFor(kind).maxTurns`, and a new local flag set when `runOnce` answers a `stuck` question.
- The "stale"/"no_recording" repeats built in `runBench` without `runOnce` also get `error` set (same function).
- `PRICES`: use exactly this table (Product Lead, review arch-r1 section 5). Keyed by the provider's model id (`LlmResult.model`), matched by the **longest** prefix. Never key on `azure:main`. A model not in the table prints cost `n/a`, never 0. Do not fill in a cached-input price from memory. `out` is `completion_tokens`, which already includes reasoning tokens, billed at the output rate (correct as is).

  ```ts
  /** USD per 1M tokens. Source: OpenAI list prices (openai.com/api/pricing; GPT-5 mini model page) as recorded in
   *  research/discovery-research/models.md, read 2026-12-05. The Azure price for this deployment is not confirmed (the Azure
   *  pricing page rendered no prices), so cost is an estimate. That source gives no cached-input price: cached input is
   *  billed here at the full input price, so cost is an upper bound whenever cache reads occur. */
  export const PRICES = { source: "OpenAI list price via research/discovery-research/models.md, 2026-12-05; Azure not confirmed; cached input at full price (upper bound)",
    models: { "gpt-5-mini": { in: 0.25, cachedIn: 0.25, out: 2.0 } } };
  ```

  `"gpt-4.1-mini": { in: 0.40, cachedIn: 0.40, out: 1.60 }` (same source; the lite deployment) may be added. Nothing else goes in. Test 6 uses `gpt-5-mini` for the known-model case and checks the longest-prefix match (for example a dated id such as `gpt-5-mini-2025-08-07`).
- `summary(rows, modelSeen)`: token sums split in/out/cacheRead (null when no call reported the field), cost, cost per correct repeat, `errors` counts, `invalidRate` per kind, `invalidShare` = invalid calls / all calls.
- Add `agent <fingerprint>` and the real model id(s) (`modelSeen`) to the existing run-note line in cli.ts (cli.ts:38), so AC3 and the AC12 gate can read the fingerprint from the output.
- Print under the table, one line each: tokens, cost (`n/a` when unknown), cost per correct, error counts, invalid rate per kind. If `errors.unclassified > 0`, print `N unclassified: harness bug to investigate`.

## Tests (tests/benchCost.test.ts, plus azureOpenAI cases)

1. Azure usage: a stubbed fetch response with `usage.prompt_tokens_details.cached_tokens: 40` and `model: "x-model"` gives `usage.cachedTokens === 40` and `model === "x-model"`. Without the block, `cachedTokens` is undefined.
2. `liveChooser` with `llm` mocked (`vi.mock` of `../src/llm/client.js`): one call fills all seven `CallLog` fields, cache-read included; a reply with an unlisted kind gives `valid: false, kind: "invalid"`; a thrown `llm` sets `threw` and rethrows. (Export `liveChooser` for the test if needed.)
3. `judgeReply`: valid listed kind; unlisted kind; schema error; `ask` always allowed; refs mode accepts `{"action":"click","ref":"e3"}`.
4. `errorClass`: one synthetic `Ending` per class, all 11 (including `unclassified` via an unknown outcome cast), plus `undefined` when the outcome is expected.
5. `replayer` on an old-style cassette (`{content, tokens}` only) gives `in/out/cacheRead/ms/finish` all null and a correct `kind`.
6. `summary`: n/a cost for an unknown model; known model gives the formula result; `invalidShare` correct.
7. AC6 privacy: run `liveChooser` with a mocked `llm` on the prompt `"PROMPT-CANARY-7731 typed secret"`, build a `BenchResult` with that repeat, `saveResult` to a temp dir, read the file: it does not contain `PROMPT-CANARY-7731` or `typed secret`.

Run: `npx vitest run tests/benchCost.test.ts`, then `tests/bench.test.ts`, `tests/azureOpenAI.test.ts`, `tests/llmClient.test.ts`, one at a time. `npm run typecheck`.

Offline check (no keys, no live call): `npm run bench` still reads 81/81, 0 stale, 0 false passes, exit 0, with tokens shown and in/out/cacheRead `n/a` for old cassettes.

## Must NOT

- Touch any fingerprinted file: `src/agent/**`, `skills/**`. Imports only.
- Change cassette `hash`, `agent`, `isStale`, `taskHash`, or any cassette file.
- Touch `src/bench/pages.ts`, `tasks.ts`, `sites/**`, `cassettes/**`, or any check.
- Store prompt text, page text, typed values or reply content in the results file. The cassette keeps `content` as today, nothing more.
- Add an env var, config file or dependency. Run a live bench.
- Build `--null`, pairs, pass^k or `--compare` (later slices).
