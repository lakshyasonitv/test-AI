# Slice 7: schema-enforced replies (I6, conditional, revertable)

- Batch 2. **Last slice, its own single commit**, after slice 6 is committed. Runs alone.
- Conditional: built now, kept only if the T2 go/no-go (AC14) says go. If not, the Foreman runs `git revert <this commit>` before the re-record. So this commit must contain everything I6 needs and nothing else.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` section 2.11 and risk R6. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC21, section 9 (Azure assumption).
- No Co-Authored-By or Claude lines. The offline bench is stale (exit 3). Expected. No re-record, no live call.

- **Expected red until T4, and only this:** `tests/bench.test.ts` "the offline runner, end to end on recorded answers" (line ~161) replays the real committed cassettes, so it fails once the fingerprint changes. Do not edit or skip it; T4's re-record turns it green. Every other test must pass. The slice report lists every failing test by name; any failing test other than that one case blocks the slice.
- **Smoke test while replay is red:** run `npm run bench -- --null` (no cassette, no key) and diff its per-task outcomes against the slice 3 gate's null results file (its path is in the slice 3 report):
  `node -e 'const f=(p)=>JSON.parse(require("fs").readFileSync(p,"utf8")).tasks.filter(t=>t.ran).map(t=>t.id+" "+t.repeats.map(r=>r.outcome).join(",")).join("\n"); console.log(f(process.argv[1])===f(process.argv[2])?"same":"DIFFERENT\n"+f(process.argv[1])+"\n--\n"+f(process.argv[2]))' <slice-3-null-file> <this-null-file>`
  Any change in a task's outcome is explained in the slice report. `pairs` must stay 0/18 with 0 false passes.

## Goal

Agent-loop model calls on Azure send a JSON schema of the active skill's allowed actions, so the provider returns a well-formed action. The zod normaliser still parses every reply. If the deployment rejects the schema, the call falls back to plain JSON mode in the same run and logs `schema_fallback` once. No environment or Azure setting changes.

## Acceptance criteria owned

AC21.

## Files you may touch

- `src/agent/actions.ts` (fingerprinted):
  - `export function actionJsonSchema(tools: readonly string[]): object`, built by walking `actionSchemas` (no new dependency).
  - `export function dropNulls(value: unknown): unknown`, removes null-valued keys recursively.
- `src/agent/loop.ts` (fingerprinted):
  - `export type Choose = (prompt: string, schema?: object) => Promise<unknown>`.
  - Call `choose(prompt, handler.explores ? undefined : actionJsonSchema([...skill.tools, "ask"]))`.
  - Parse `agentAction.safeParse(dropNulls(modelTurn.response))`.
- `src/llm/client.ts`: `LlmOpts.jsonSchema?: object`, forwarded to azure only (gemini and claude drop it, like `jsonEnvelope`). The fallback lives here.
- `src/llm/azureOpenAI.ts`: when `opts.jsonSchema` is set, `body.response_format = { type: "json_schema", json_schema: { name: "agent_action", strict: true, schema } }` in place of `json_object`.
- `src/bench/run.ts`: `liveChooser`'s `choose(prompt, schema)` forwards `jsonSchema: schema` to `llm`.
- `src/bench/score.ts`: `judgeReply` applies `dropNulls` before parsing, so bench validity matches the loop.
- `src/stages/salesforcePdfTrial.ts`: the product chooser at line ~88 forwards the schema the same way. Outside the fingerprint; needed so product runs get it too (R6). `grep -rn "Choose\b\|choose(prompt" src` for any other agent-loop chooser and forward there too. Do not change `src/explore/run.ts`: its wrapper keeps calling `choose(prompt)`, so explore never gets a schema.
- **Scope condition (accepted deviation 2):** every I6 change, in `src/agent`, `src/llm`, `src/bench` (`run.ts`, `score.ts`) and `src/stages`, sits in this one commit, so one `git revert` removes all of I6. The slice report lists every chooser that forwards the schema (bench `liveChooser`, the product chooser in `salesforcePdfTrial.ts`, any other found by the grep) and the one that deliberately does not (the explore wrapper in `src/explore/run.ts`).
- New tests `tests/agentSchema.test.ts`, `tests/llmSchemaFallback.test.ts`.

## Schema shape

OpenAI strict mode needs an object root, every property required, and `additionalProperties: false`. So use one flat object, not `anyOf` at the root:
- `action`: `{ type: "string", enum: [allowed kinds] }`.
- Every field used by any allowed kind, once: its JSON type from the zod type (string, integer, boolean, enum -> string enum (union of values when two kinds share a key such as `role`), array of strings, array of objects for `plan.fields`), made nullable (`type: [<t>, "null"]`), listed in `required`.
- Nested objects (`plan.fields` items) follow the same rules.
- The model fills unused fields with null; `dropNulls` removes them; zod then applies each kind's own rules and defaults.

## Fallback

In `llm()` (azure branch): if `jsonSchema` is set and the module flag `schemaRejected` is false, call with the schema. If Azure answers HTTP 400 and the error names `response_format`, `json_schema` or `schema`, set `schemaRejected = true`, `console.warn("[llm] schema_fallback: ...short reason")` once per process, and retry the same call without `jsonSchema` (plain `json_object`). Later calls skip the schema. Any other error is thrown as today. Check how `backoff.ts` treats a 400 so the fallback is not swallowed by a retry loop.

## Tests

`tests/agentSchema.test.ts`:
1. `actionJsonSchema(skillFor("general").tools + ask)`: root `type: "object"`, `additionalProperties: false`, every property in `required`, `action.enum` equals the allowed kinds, no kind outside them.
2. For every `actionExample[k]` of an allowed kind: fill every missing schema property with null, `dropNulls`, and parse with `agentAction` -> success, equal to the example (proves the schema and the normaliser agree).
3. `dropNulls` removes nested nulls and keeps `0`, `false`, `""`.
4. The loop sends a schema for the general skill and none when `handler.explores` (stub chooser records its second argument; a small `setContent` page).

`tests/llmSchemaFallback.test.ts` (stubbed `fetch`, azure env set inside the test only and restored after):
1. Schema accepted: the request body has `response_format.type === "json_schema"` and `json_schema.name === "agent_action"`.
2. Schema rejected: first response 400 naming `response_format`; the same call is retried with `json_object`, returns the content; `schema_fallback` logged once; a second `llm` call sends `json_object` straight away and logs nothing new.
3. A 400 that is not about the schema is thrown as before.
4. Gemini and Claude paths never receive `jsonSchema` (follow how `tests/llmClient.test.ts` checks `jsonEnvelope`).

Product chooser forwarding (in `tests/agentSchema.test.ts` or the existing salesforcePdfTrial test file, whichever already builds that chooser): with `llm` mocked (`vi.mock` of `src/llm/client.js`), calling the product chooser with a prompt and a schema passes `jsonSchema: <that schema>` to `llm`; without a schema it passes none.

Also run, one at a time: `tests/azureOpenAI.test.ts`, `tests/llmClient.test.ts`, `tests/claudeProvider.test.ts`, `tests/backoff.test.ts`, `tests/benchCost.test.ts`, `tests/agentExamples.test.ts`, `tests/agentErrorText.test.ts`, `tests/generalAgent.test.ts`, `tests/agentReplay.test.ts`, `tests/livePdfTrial.test.ts`. `dropNulls` and the new `Choose` signature reach explore through the shared loop, so also run, one at a time, `tests/exploreCases.test.ts`, `tests/exploreRevealed.test.ts`, `tests/exploreRewrite.test.ts`, `tests/agentWander.test.ts`, `tests/agentWanderG1.test.ts`. `npm run typecheck`.

Revert check (paste the result): on a scratch branch, `git revert --no-edit HEAD` applies cleanly and `npm run typecheck` passes. Delete the scratch branch afterwards.

## Must NOT

- Add an env var, Azure setting, api-version or feature flag. The schema is always sent on Azure until the deployment rejects it.
- Remove or loosen the zod normaliser, or skip `agentAction` parsing.
- Send a schema for explore, or change `src/explore/**`.
- Mix any non-I6 change into this commit.
- Touch fixtures, twins, checks or cassettes. Re-record or run live.
