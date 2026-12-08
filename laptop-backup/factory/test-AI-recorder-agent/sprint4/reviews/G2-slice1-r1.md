# G2 Tech Lead review: Sprint 4 slice 1 (strict answer, effort per turn, one chooser), round 1

Diff: `git diff ef478e4..sprint4/slice1` in `wt-s4-slice1`. Spec: slices/1-strict-effort-chooser.md, architecture.md 3.1 to 3.5.

## What holds up
- One chooser (AC13) is a real removal: the old inline default in `runPdfTrial` and the separate `llm` call plus `JSON.parse` in `bench/run.ts` are now one `liveTurn`. That is a net simplification.
- Client stripping (`client.ts`) matches the existing `jsonEnvelope` pattern; no new layer.
- The fingerprint change (`cassette.ts`) is one line plus the doc comment and skips missing files as the spec asks.
- `actionJsonSchema` / `fieldSchema` / `variants` handle only what `actionSchemas` uses (ZodOptional, ZodCatch, ZodDefault, int, boolean, arrays of strings or objects; everything else falls back to `string`, and zod still validates). It uses no keyword outside the allowed list. There is no generic zod-to-JSON-schema library in the reuse list, and pulling in `zod-to-json-schema` would emit the forbidden length/range keywords anyway, so the hand-written version is justified.
- `fromReply` is small and does one thing.
- No scope creep: no prompt, view, fill, backoff.ts, env var or other-stage changes.

## The two notes from the Foreman
- **400 fallback regex on the whole error text: keep as is.** architecture 3.3 specifies exactly this rule (the full text, with content_filter checked first). It only applies when the body was strict (`strict &&`). A 400 on a strict body that mentions `response_format`, `json_schema` or `reasoning_effort` is almost always about those fields. If it isn't, the cost is that this process sends today's exact body from then on, which is the safe default. The unrelated error then comes back on the plain retry and is thrown as it is today. Narrowing the check to `error.param`/`error.code` would risk missing Azure's real rejections, which often name the field only in `message`. No change.
- **makeBody/send not re-indented: this does need a fix (item 1).** No linter or formatter is set up in this repo (package.json has none). So nothing will tidy it, and as written the closure bodies look like the outer function's body.

## Items

1. `src/llm/azureOpenAI.ts:159-175`: inline `makeBody` into `send`. `makeBody` has one caller (`send`, line 175), so it is a single-use closure. Build the body directly at the top of `send(strict)`: same statements, same order, no `return body`. Then re-indent the body of `send` (lines 174-251) one level so the closure reads as a closure. Why: this removes a layer that exists for one call, and fixes the misleading indentation in the file's most delicate function. Behavior stays the same; the re-indent is whitespace-only, so check it with `git diff -w`.

2. `src/agent/loop.ts:251-252, 373-374`: remove `firstTurn` (the declaration, the `firstTurn ||` term and the `firstTurn = false;` line), and update the comment at 251 to "a screen not seen before (so always the first) or after a re-plan". Why: `seenKeys` is created empty in each `runAgentTask` call. On the first model call `!seenKeys.has(here.key)` is therefore always true, so `firstTurn` can never change `planTurn`. A resumed run after an `ask` is a new `runAgentTask` call (`loop.ts:425` returns, then `runPdfTrial` calls it again), so it starts with an empty set too. The slice spec names `firstTurn` explicitly, but the term is dead: removing it changes no behavior, and the existing tests (the `["medium","minimal","minimal","medium","minimal"]` sequence and "resumed run starts medium") must still pass unchanged. If the Architect wants it kept as documentation, a comment does that job better than a dead variable.

Nothing else. Tests are not to be touched.

REVISE

---
Plain-language note: I read the full diff of the product files (actions.ts, loop.ts, azureOpenAI.ts, client.ts, salesforcePdfTrial.ts, bench/run.ts, cassette.ts) against the slice spec and architecture 3.3. I looked at the tests only to confirm how a resume works. I assumed G1's test results are right and did not re-run anything. I did not review the test files line by line, since behavior is fixed and G1 owns them.
