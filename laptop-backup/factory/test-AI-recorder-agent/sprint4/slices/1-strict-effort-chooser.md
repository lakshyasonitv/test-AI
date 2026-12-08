# Slice 1: Strict answer, effort per turn, one chooser

Builder: Developer (Sonnet). Review: Architect.
Base: `prototype/recorder-browser-worker` after the merges in architecture.md "Base". Merges first.

## Goal
The agent's turn call asks Azure for a strict JSON answer whose schema comes from the skill's actions. A reply that the strict shape fills with nulls still parses through zod. If Azure rejects the format or the effort, the call falls back once to today's exact body and stays on it for the rest of the process. Plan turns think harder ("medium") and routine turns less ("minimal"). The product and the scorecard make the call through one function. The cassette fingerprint covers `src/llm` and the stage files that shape the call.

## ACs covered
AC7, AC8, AC9, AC12, AC13. It also owns the cassette-fingerprint fix. AC16 for its files.

## Files it may touch
- `src/agent/loop.ts`:
  - only the seam (below);
  - `firstTurn`, `seenKeys`, the `schema` const, the two effort constants, the `choose(...)` call line, and the `agentAction.safeParse(...)` line.
- `src/agent/actions.ts`
- `src/llm/client.ts`
- `src/llm/azureOpenAI.ts`
- `src/stages/salesforcePdfTrial.ts`
- `src/bench/run.ts`
- `src/bench/cassette.ts`
- `tests/azureOpenAI.test.ts` (add cases only)
- `tests/llmClient.test.ts` (add cases only)
- `tests/bench.test.ts` (add cases only)
- `tests/agentTurnCall.test.ts` (new)

## FIRST commit: the seam (slices 2 and 3 branch from it)
Keep it to about 8 lines, with the suite green:
- `export type TurnOptions` and `export type Choose = (prompt: string, turn?: TurnOptions) => Promise<unknown>` (architecture 3.1).
- Per turn, right after 3a's `if (pending) { ... }` block and before `markSecrets`: `const here = await screenKey(page);`.
- Function scope: `let replanNext = false;`.
  - Set it to `true` inside `if (reached === "replan") { ... }`.
  - Set it to `false` on the line right after `modelTurn.response = await choose(...)`.

Nothing reads `here` or `replanNext` in this commit. That is fine.

## Interfaces it must honor
architecture.md 3.1 to 3.5. Keep exact names: `TurnOptions`, `Choose`, `actionJsonSchema`, `fromReply`, `LlmOpts.jsonSchema`, `LlmOpts.effort`, `AzureOpenAIOpts.jsonSchema`, `AzureOpenAIOpts.effort`, `resetStrictFallback`, `liveTurn`, `productChooser`, and the exported `liveChooser`.

## Behaviour
- **Schema (AC7).** `actionJsonSchema([...skill.tools, "ask"])` is built once per `runAgentTask` call and passed on every turn. The variant rules are in architecture 3.2.
  - The schema may use only these keywords: `type`, `enum`, `properties`, `required`, `additionalProperties: false`, `items` and `anyOf`. Nullable is written as `["T", "null"]`.
  - No length, pattern or range keywords.
- **Parse (AC7).** `agentAction.safeParse(fromReply(modelTurn.response))`. The rest of the invalid-reply path is unchanged.
- **Effort (AC12).**
  - Constants in loop.ts: `const PLAN_EFFORT = "medium", ROUTINE_EFFORT = "minimal";`.
  - At the `choose` call: `planTurn = firstTurn || !seenKeys.has(here.key) || replanNext`. Then set `firstTurn = false` and run `seenKeys.add(here.key)`.
  - Do this at the call, so a turn that makes no model call (slice 3's refill turn) uses nothing up.
  - Call `choose(prompt, { schema, ...(effortSkill ? { effort: planTurn ? PLAN_EFFORT : ROUTINE_EFFORT } : {}) })`, where `const effortSkill = task.kind === "general" || task.kind === "fill_form"` (PL ruling 7).
  - The upload skill (the Salesforce path, not measured) passes no `effort`, so Azure keeps the configured effort. It still gets the `schema`: the strict schema applies to every agent turn.
- **Client (AC9).** The Azure branch forwards `jsonSchema` and `effort` as they are. `reasoningEffort` stays `resolvedReasoningEffort(role)`. The Gemini and Claude branches strip both new keys, so their calls are byte-identical to today.
- **Azure body and fallback (AC8).** See architecture 3.3. Keep the classification inside the fetch callback, where the full error text is available. Do the retry around `callWithPool`, and do not touch `backoff.ts`. Log one warning line, for example: `[azureOpenAI] strict format or reasoning effort rejected; using json_object and the configured effort from now on`.
- **One chooser (AC13).**
  - `runPdfTrial`'s default `choose` becomes `productChooser(state)`, which calls `liveTurn` and adds its tokens to `state.tokens`.
  - `src/bench/run.ts` `liveChooser` calls `liveTurn`. It adds tokens and calls to its own state and pushes `{ content, tokens }` when recording.
  - `replayer().choose` gains an ignored `_turn?` parameter.
- **Fingerprint.**
  - `agentFiles(root)` also lists every `.ts` in `src/llm`, plus these files when they exist: `src/stages/salesforcePdfTrial.ts`, `src/stages/networkSettle.ts`, `src/stages/testData.ts`, `src/stages/nativePdfForm.ts`, `src/schema/appModel.ts`.
  - Missing folders and files are skipped, so `tests/bench.test.ts:181` (temp root) is unchanged.
  - Update the doc comment above `agentFiles`.

## Must NOT build
- No change to what the prompt says, to the view, or to fills (slices 2 and 3).
- No schema or effort for `proposeChecks`, test generation, healing, or any other stage. No change to Gemini or Claude request bodies.
- No new environment variable or setting. No change to `backoff.ts`, `llmContext.ts` defaults, `recorderSessions.ts` or the scorecard page.
- No root `anyOf`, and no flat all-nullable shape (architecture 3.2 explains why).

## Tests
**`tests/azureOpenAI.test.ts`** (mocked fetch; call `resetStrictFallback()` in `beforeEach`):
- **Schema in the body (AC7).** With `jsonSchema` and `effort: "minimal"`, the body has `response_format.type === "json_schema"`, `json_schema.strict === true`, the same schema object, and `reasoning_effort: "minimal"`.
- **Nulls (AC7).** `agentAction.parse(fromReply({ a: { action: "click", role: "button", name: "Next", nth: null } }))` deep-equals `agentAction.parse({ action: "click", role: "button", name: "Next" })`. Do the same for a plan whose items carry `nth: null`, with `steps: null, expect: null`.
- **Parity (AC7).**
  - For `actionKinds`, the union of the `action` enums across variants equals the kinds given.
  - For each kind, the union of the property keys of its variants equals `Object.keys(schema.shape)`.
  - The plan `fields` items match the item shape's keys.
- **Fallback on `json_schema` (AC8).** A 400 whose body names `json_schema` leads to a second request with `response_format: {type: "json_object"}` and the configured `reasoning_effort`, which returns the action. One `console.warn`.
- **Sticky fallback (AC8).** The next call goes straight to `json_object` (one fetch).
- **Rejected `minimal` (AC8, AC12).** A 400 naming `reasoning_effort` leads to the same single fallback.
- **No retry for other 400s (AC8).** A 400 that names neither is not retried (one fetch, the error thrown as today).
- **content_filter (AC8).** A content_filter 400 on a strict body is not retried and keeps its error class.
- **No options, no change.** A call with no `jsonSchema` and no `effort` has today's exact body.

**`tests/llmClient.test.ts`:** with the Gemini or Claude provider, `jsonSchema` and `effort` never reach `gemini()` or `claude()` (`toEqual` on the call options).

**`tests/bench.test.ts`:**
- In a temp root, editing a file under `src/llm` changes `agentFingerprint`, and so does editing `src/stages/salesforcePdfTrial.ts`.
- Editing an unlisted stage file (for example `src/stages/generator.ts`) does not.

**`tests/agentTurnCall.test.ts`** (new):
- **One chooser (AC13).** Mock `../src/llm/client.js`'s `llm`, then:
  1. call `productChooser(state)("p", opts)`;
  2. call `liveChooser()` from `src/bench/run.ts` as `.choose("p", opts)`;
  3. check that the two `llm` option objects are deep-equal and carry `jsonSchema`, `effort`, `role: "main"` and `stage: "live-pdf"`.
- **proposeChecks sends no schema (AC9).** Start a general run with `proposeChecks: true` and a spying chooser that records `(prompt, turn)`. The proposal call's `turn` is `undefined`.
- **Effort per call (AC12).** A two-screen click-only fixture: screen A has buttons "More" (reveals a paragraph, same key) and "Next" (goes to B); B has a "Back" button.
  - The scripted chooser records `turn.effort`.
  - The calls are: click "More", click "More again" or similar, click "Next", then on B one more action, then stop. The record must start `["medium", "minimal", "minimal", "medium", "minimal"]`.
  - Use no form, so the test does not depend on slice 3.
- **Upload skill sends no effort (AC12, PL ruling 7).** Run one upload-skill turn (the `uploadFile` skill with a scripted chooser, copying the `tests/livePdfTrial.test.ts` fixture pattern) and record `(prompt, turn)`. `turn.effort` is `undefined` and `turn.schema` is set.
- **First turn after an answer (AC12).** After a person's answer to an `ask`, the first call of the resumed run is `"medium"`.
- **The schema is passed (AC7).** The same fixture records `turn.schema.schema` and checks that it lists the general skill's kinds plus "ask".

Also run `tests/generalAgent.test.ts`, `tests/formFillTrial.test.ts`, `tests/agentWander.test.ts`, `tests/livePdfTrial.test.ts`, `tests/trialReplay.test.ts`, `npx tsc --noEmit` and `npm run bench`. The cassettes become stale under the new fingerprint, so the offline bench exiting 3 is expected. Say so in the hand-back; the Foreman re-records at the after-run.
