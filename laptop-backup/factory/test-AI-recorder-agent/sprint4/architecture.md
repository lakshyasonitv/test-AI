# Architecture: Sprint 4 "Smarter with less"

Date: 2026-12-03. Author: Architect (Opus). PRD: `.factory/sprint4/prd.md`, approved, 16 ACs.

**Base.** `prototype/recorder-browser-worker` after these merges, in this order:
1. 3a slice 1 (`agent/s3a-result-offer`).
2. 3a slice 2 (`agent/s3a-no-wandering`).
3. 3a slice 3 (`agent/s3a-values-names`).
4. `agent/sprint3-scorecard`.

Line numbers below come from the 3a worktrees' working trees (`tb-s3a-no-wandering/src/agent/loop.ts`, `tb-s3a-values-names/src/agent/skills/fillForm.ts`, `tb-sprint3/src/bench/*`). They will shift after the merges. Each slice must find its spot by the code quoted, not by the number.

## 1. Reuse list (reuse before write)

| Need | Already there | Where |
|---|---|---|
| Screen identity, label for "New screen" | `screenKey(page)` → `{ key, label }` (3a) | `src/agent/guards.ts` |
| Open dialog | `modalScope(page)` (3a) | `guards.ts` |
| Dialog-first text and marker line | the `tree` block and "A dialog is open; close it to reach the page" (3a) | `loop.ts` ~289-293 |
| Re-plan moment | `NoProgress.acted(...) === "replan"` and its `carry` text (3a) | `loop.ts` ~338-344 |
| Last control acted on | `lastTarget` (3a) | `loop.ts` ~214, ~453 |
| Unresolved proposal hook | `ctx.didNotResolve` (reassigned each turn) | `loop.ts` ~389 |
| Uniqueness, visibility, interactability | `isUniqueVisible`, `isInteractable` | `guards.ts` |
| Purchase hold on fills | `holdSubmit` inside the target block | `loop.ts` ~480-487 |
| Saved address for same-named controls | `stableIdentity` / `priceFreeIdentity` (3a slice 3) inside the target block | `loop.ts` ~452 |
| Plan, filled list, code-made values | `FormRunState.plan/filled`, `FormPlanned.kind/token/facts`, `pageFieldValue`, `keyOf`, `typeable`, `describeField` | `src/agent/skills/fillForm.ts` |
| Model-path fill, select, check (event, step line, feedback) | `fillFormHandler.act` (general spreads `...base`, so it inherits new hooks with zero diff) | `fillForm.ts` ~409-444 |
| Secret redaction of page text | `markSecrets`, `redactSecrets` (read only, never edited) | `src/agent/secrets.ts` |
| Line normalising for a text diff | `bodyLines` | `src/agent/checks.ts` (imported, never edited) |
| "What can a test act on" role list | `INTERACTIVE_ROLES`: AC3's 14 control roles plus `heading` | `src/schema/appModel.ts:476` |
| One LLM entry point, provider per role | `llm()`, `LlmOpts`, `resolvedReasoningEffort` | `src/llm/client.ts`, `llmContext.ts` |
| Azure body, error classes, retry | `azureOpenAI()`, `callWithPool` (a 400 already passes straight through) | `src/llm/azureOpenAI.ts`, `backoff.ts` (unchanged) |
| Action union and allowed kinds | `actionSchemas`, `agentAction`, `actionKinds` | `src/agent/actions.ts` |
| Chooser type plumbing | `Choose` in loop.ts; `recorderSessions` derives its own from `runPdfTrial` | `loop.ts:143`, `recorderSessions.ts` `Parameters<typeof runPdfTrial>[4]` |
| Scorecard runner, cassettes, stale rule | `liveChooser`, `replayer`, `agentFiles`, `agentFingerprint` | `src/bench/run.ts`, `src/bench/cassette.ts` |
| Fixture pattern | local HTML server, scripted chooser, `run`/`settled` | `tests/agentWander.test.ts`, `tests/generalAgent.test.ts` |

Nothing new goes into `package.json`. No Supabase migration, no Azure setting, no new environment variable. zod is 3.25 and has no JSON-schema export for v3 schemas, so the strict schema comes from a short walk over `actionSchemas` (section 3.2).

## 2. Files touched

| File | Slice | Change |
|---|---|---|
| `src/agent/loop.ts` | 1 (seam + chooser), 2 (view), 3 (cache) | see the region table in section 5 |
| `src/agent/actions.ts` | 1 | `actionJsonSchema`, `fromReply` |
| `src/llm/client.ts` | 1 | `LlmOpts.jsonSchema`, `LlmOpts.effort`: forwarded to Azure, stripped for Gemini and Claude |
| `src/llm/azureOpenAI.ts` | 1 | strict body, one-time fallback, process flag, test reset |
| `src/stages/salesforcePdfTrial.ts` | 1 | `liveTurn` (the one shared call), `productChooser`, `runPdfTrial` default uses it |
| `src/bench/run.ts` | 1 | `liveChooser` uses `liveTurn`, exported for the AC13 test |
| `src/bench/cassette.ts` | 1 | fingerprint covers `src/llm` and the named stage and schema files; `replayer` takes and ignores turn options |
| `src/agent/view.ts` (new) | 2 | `interactiveOnly`, `changeBlock`, `formView` |
| `src/agent/skills/fillForm.ts` | 3 | `codeFill`, `reuse`, per-screen field memory |
| Tests | 1: `tests/azureOpenAI.test.ts` (added cases), `tests/llmClient.test.ts` (added cases), `tests/bench.test.ts` (added cases), new `tests/agentTurnCall.test.ts`; 2: new `tests/agentView.test.ts`, `tests/agentWander.test.ts` (2 tests change, section 7); 3: new `tests/agentCache.test.ts` | |

**Zero diff (AC14), checked at G4.** `src/agent/purchaseGuard.ts`, `src/agent/secrets.ts`, `src/agent/skills/general.ts` (the whole file, not just `track`/`proven`/`finishDone`), `src/agent/checks.ts`, `src/agent/guards.ts`, `src/llm/backoff.ts`, `skills/*/SKILL.md`. None of the ACs needs a playbook line: the form view says itself that the page continues, and the code fills give their own feedback.

## 3. Interfaces

### 3.1 Turn options and the chooser (slice 1 seam, `loop.ts`)

```ts
export type TurnOptions = {
  /** AC7: the strict response schema (Azure json_schema, strict). */
  schema?: { name: string; schema: Record<string, unknown> };
  /** AC12: plan turns "medium", routine turns "minimal". Sent only when task.kind is "general" or "fill_form";
   *  an upload-skill (Salesforce) turn passes no effort and keeps the configured effort. The schema goes on every agent turn. */
  effort?: "medium" | "minimal";
};
export type Choose = (prompt: string, turn?: TurnOptions) => Promise<unknown>;
```

Every existing scripted chooser `(prompt) => ...` still type-checks and ignores the second argument. `proposeChecks` calls `choose(prompt)` with no options, so it gets no schema (AC9). `recorderSessions` needs no edit: its `Choose` is `Parameters<typeof runPdfTrial>[4]`.

### 3.2 Strict schema and reply reading (slice 1, `actions.ts`)

```ts
/** AC7. Root {"a": {anyOf: variants}} (OpenAI strict needs an object root). Only type, enum, properties,
 *  required, additionalProperties:false, items, anyOf and nullable types: zod keeps every length and range rule. */
export function actionJsonSchema(kinds: readonly string[]): { name: "agent_action"; schema: Record<string, unknown> };

/** The reply as the loop parses it: {"a": X} with exactly that one key becomes X, then null-valued keys are removed
 *  at any depth. A json_object reply, a cassette, or a scripted reply with no wrapper passes through unchanged.
 *  fromReply(null) is null (the unparseable-content path stays an invalid reply). A reply with `"nth": null` that zod
 *  refused before is now accepted as "no nth": more lenient, never less safe (no test relies on that refusal; checked). */
export function fromReply(raw: unknown): unknown;
```

**Variant rules.** The walk is about 30 lines over the zod v3 shapes of the allowed kinds.
- **Required and optional keys.** A key is required unless it is `ZodOptional` or `ZodCatch` (`nth`, `steps`, `expect`, scroll `name`). `ZodDefault` keys are required (`fields`, `purpose`, `submit`, `options`), so the model always sends them.
- **Two variants per kind.** Each kind makes one variant with every key, with its optional keys as `[T, "null"]`. A kind that has optional keys also makes a second variant with only the required keys.
- **Grouping.** Variants with the same properties are merged into one, with `action: { type: "string", enum: [...] }`. For example, the seven control and field kinds share `{ action, role, name }` and `{ action, role, name, nth|null }`.
- **Nested objects.** Plan `fields` items use the same two-variant rule: `{role, name, purpose}` and `{role, name, purpose, nth|null}`.
- **Types.** `ZodString`, `ZodEnum` and `ZodLiteral` become `string`; `role` is a plain string, and zod checks the role list. `ZodNumber` becomes `integer` when it has an int check; `ZodBoolean` becomes `boolean`; `ZodArray` becomes `array` with its items.
- **Size.** For the general skill this is about 12 variants.

**Why this shape (numbers for AC15).** Today a click reply is `{"action":"click","role":"button","name":"Next"}`, 48 characters.

| Shape | Click reply | Plan with 3 fields (about 230 today) | Schema prompt cost per call |
|---|---|---|---|
| Flat object, every key nullable | about 200 chars (13 `"x":null` keys) | about +170 | about 170 tokens |
| **Chosen: grouped anyOf, two variants per kind** | 54 chars (+6: the `{"a":` … `}` wrapper) | +6 | about 500 tokens |

The flat shape costs fewer tokens per call, but it would more than quadruple short replies, and AC15 forbids that. The chosen shape adds only the wrapper to each reply. Its cost is about 500 prompt tokens per call. That cost is a risk for AC15's token target (section 9).

### 3.3 LLM options (slice 1)

```ts
// client.ts
export type LlmOpts = Omit<GeminiOpts, "model"> & { role; jsonEnvelope?;
  jsonSchema?: { name: string; schema: Record<string, unknown> };   // Azure only
  effort?: string;                                                   // Azure only: overrides the configured reasoning effort for this call
};
// Gemini and Claude branches strip jsonSchema and effort, exactly as jsonEnvelope is stripped for Gemini today.
// Azure branch: unchanged call, so `reasoningEffort: resolvedReasoningEffort(role)` stays the configured value, and jsonSchema/effort ride along.

// azureOpenAI.ts
interface AzureOpenAIOpts { ...; jsonSchema?: { name: string; schema: Record<string, unknown> }; effort?: string }
export function resetStrictFallback(): void;   // tests only
```

**Azure body rules (AC7, AC8, AC12)**
- **Strict body.** It is sent when `(jsonSchema || effort)` and the process flag `plainOnly` is false. When `jsonSchema` is set, `response_format` is `{ type: "json_schema", json_schema: { name, strict: true, schema } }`, otherwise `json_object`. `reasoning_effort` is `effort ?? reasoningEffort`. The messages are identical to today's (the system line "Respond with valid JSON only." stays).
- **Plain body.** In every other case the body is today's exact body.
- **Fallback.** It triggers only on a strict body. Inside the fetch callback, when `res.status === 400`, the full error text matches `/response_format|json_schema|reasoning_effort/` and the text is not a content_filter body, the thrown error gets `strictRejected = true`. The content_filter check stays first and unchanged.
- **The retry.** Around `callWithPool`: on `strictRejected`, set `plainOnly = true`, log one `console.warn` line, and send once more with the plain body. This happens once per process. Every later call goes straight to the plain body.
- **Unchanged.** Other 400s, content_filter, refusal, truncation and `backoff.ts` behave as today. The rejected attempt is counted by `recordAmbient` as one failed call, as any rejected call is today.

### 3.4 The one live call (slice 1, `salesforcePdfTrial.ts`, AC13)

```ts
/** The agent turn's model call, shared by the product and the scorecard. */
export async function liveTurn(prompt: string, turn: TurnOptions = {}): Promise<{ reply: unknown; content: string; tokens: number }>;
  // llm(prompt, { role: "main", stage: "live-pdf", json: true, ...(turn.schema ? { jsonSchema: turn.schema } : {}), ...(turn.effort ? { effort: turn.effort } : {}) })
  // reply = JSON.parse(content), or null when it does not parse (today's rule)
/** runPdfTrial's default chooser: liveTurn, adding tokens to state.tokens. */
export function productChooser(state: TrialState): Choose;
```
`src/bench/run.ts` `liveChooser(record?)` calls `liveTurn` and adds to its own counters and recording. It is exported. `replayer().choose(prompt, _turn?)` ignores the options.

### 3.5 Loop seam (slice 1, first commit)

```ts
// per turn, right after the 3a `if (pending) {...}` block and before markSecrets:
const here = await screenKey(page);          // the screen before the model call (AC4, AC11, AC12)
// function scope:
let replanNext = false;                       // set true where NoProgress.acted returns "replan"; set false right after `await choose(...)`
```
The second `screenKey` read is on purpose. 3a's own read stays after `choose()`, because that is its quiet window. The read before the call can see carousel text that is not marked volatile yet, on the first turn of a new document. That only makes a key look new: one extra "medium" turn or one missed cache hit. It never causes a wrong action.

### 3.6 View (slice 2, new `src/agent/view.ts`)

```ts
/** Pure, AC3. Keeps: lines whose role is in INTERACTIVE_ROLES (controls and heading); alert and status lines and the
 *  lines indented under them; and the nearest preceding text line of each control whose role+name occurs more than once
 *  among the kept control lines. A text line is a non-kept line that carries text ("- paragraph: X", "- text: X",
 *  '- generic "X"'); container lines with no text ("- list:", "- listitem:") and property lines ("- /url: ...") are dropped. */
export function interactiveOnly(aria: string): string;

/** Pure, AC4. prev = the redacted whole-page snapshot and key of the previous prompt.
 *  Key changed -> "New screen: <label>". Else up to 15 lines from bodyLines(now) not in bodyLines(prev) ("Added: x")
 *  then bodyLines(prev) not in bodyLines(now) ("Gone: x"); within each, lines that are not control lines come first,
 *  so a new message is not pushed out by eight filled values. None -> "Nothing on the screen changed after your last action." */
export function changeBlock(prev: { key: string; text: string }, now: { key: string; label: string; text: string }): string;

/** Page, AC2. The form owning `field` (el.form ?? closest form): interactiveOnly of its ariaSnapshot, then of each control
 *  outside it whose `form` attribute points at it, then of every visible h1, h2, [role=alert], [role=status] on the page,
 *  and only THEN the line "(the page continues outside this form)" (appended after filtering, as the dialog marker is,
 *  or interactiveOnly would drop it). null when the field is detached or not in a form. Page code is a string or
 *  new Function body with no named inner functions (TD-40). It marks elements with data-tb-scope to get Locators and
 *  removes every mark before it returns (identity.ts does not read data-tb-*, but no mark may outlive the read). */
export async function formView(page: Page, field: Locator): Promise<string | null>;
```

**Which part is shown (decided in the loop, every turn).** All of it is built from the redacted full snapshot `redactSecrets(whole, hidden)`.
1. **Widen turn** (AC5): today's 3a `tree`, unfiltered. That is the dialog first with the page behind it when a dialog is open, else the 16,000-cut page. A widen turn happens on the turn after any of these:
   - `ctx.didNotResolve`;
   - a re-plan (`replanNext`);
   - a `stop` while the previous view was narrowed. Such a stop does not end the run; it gets one widen turn. A stop on any other view behaves exactly as today.
2. **Dialog open** (AC1): "A dialog is open; close it to reach the page" + `interactiveOnly(dialog snapshot)`, cut at 8,000 with "(dialog continues)". The page behind is not shown.
3. **Form view** (AC2): applies when the last action line is a field action (`/^(Filled|Chose an option in|Ticked|Unticked) /`) and `formView(page, lastTarget)` returns a string. That string is used as it is: it is already filtered, and the continuation line is appended last.
4. **Otherwise**: `interactiveOnly(whole)`, cut at 16,000 with "(page continues; scroll to see more)".

Then 3a's skip-link line filter runs, as today. The change block (AC4) goes on its own line BEFORE `"Current accessibility tree:\n"`: "What changed since your last action: ...". It appears only when `state.actions` grew since the last prompt, or the last turn scrolled. `snapshot`, `state.screens`, `afterSnapshot`, `hadControls`, `screenSignals`, the checks, the purchase guard and target resolution never read the view (AC6).

### 3.7 Cache (slice 3)

```ts
// loop.ts
Ctx.screen?: string;                       // `here.key`, set every turn
SkillHandler.codeFill?(ctx: Ctx): Promise<AgentAction | undefined>;
  // The next planned field, in plan order, that is not in `filled`, is unique and visible now, and is either a typeable kind
  // other than "other" (-> fill) or kind "select" (-> select). Checkboxes, radios and custom lists stay with the model.
SkillHandler.reuse?(ctx: Ctx): Promise<boolean>;
  // AC11. True when this screen's remembered fields all pass a live re-check and the empty ones were taken off `filled`.

// fillForm.ts
FormRunState.screens?: Record<string, { role: string; name: string; purpose: string; kind: string }[]>;   // never a value
```

**Where the memory lives.** The memory sits on `run.form`. It lives for the run, survives a pause and resume within the run, is never put in `trialState()`, is never saved and is never shared.

**What is remembered.** On every successful fill or select in `fillFormHandler.act`, after `f.filled.push(key)`, the field is added once to `f.screens[ctx.screen]` as `{ role, name, purpose, kind }`.

**`reuse` steps**
1. If `f.screens[ctx.screen]` is missing, return false.
2. Find the remembered fields that are in `filled` but empty on the live page: `value === ""` for inputs, textareas and selects. If there are none, return false. This is cheap, so it can run every turn.
3. For every remembered field, check:
   - `getByRole(role, { name, exact: true })` is `isUniqueVisible` and `isInteractable`;
   - `describeField(...).type === kind`;
   - the field is not locked and not secret.

   If any check fails, delete the entry and return false. The model then plans as today.
4. Otherwise remove the empty ones from `filled` and return true.

**Loop: one shared action path.** The target block (`const control = ...` through the `catch`, ~415-499) becomes one local function:

```ts
const actOn = async (control: Extract<AgentAction, { role: string }>): Promise<"return" | "continue" | "next">
```

The model's proposal and every code fill call it. It holds uniqueness, `nth`, skip link, dialog refusal, `isInteractable`, the purchase guard, `stableIdentity`, `lastTarget` and `blockers`, search, click, `holdSubmit` with `handler.act`, and the action-failure catch. It is moved, not changed.

```ts
const codeFills = async (): Promise<boolean> => {      // true = the run returned (question, purchase, finish)
  for (let last = "";;) {
    const a = await handler.codeFill?.(ctx); if (!a) return false;
    const k = a.role + "|" + a.name; if (k === last) return false;   // the last one did not land: its feedback stands
    last = k;
    if (await actOn(a) === "return") return true;
  }
};
```

**When the code fills run**
- After an accepted plan: right after `handler.act(ctx, plan)` returns "continue", in the same turn, with no turn increment.
- After `afterSnapshot`, before the prompt:
  ```ts
  if (await handler.reuse?.(ctx)) {
    await endQuiet(page);                          // 3a's quiet window is still on here; fills must not mark text volatile
    ctx.didNotResolve = reason => ctx.note(reason); // not last turn's closure (that one holds last turn's action and key)
    if (await codeFills()) return;
    continue;
  }
  ```
  That turn makes no model call, and the next turn re-reads the page. After the rebase on slice 2, this closure also sets slice 2's `widen = true`.

## 4. Where new code lives
- Model call options and provider body: `src/llm/` (client and Azure only).
- The shared live call: `src/stages/salesforcePdfTrial.ts`, next to the product's chooser. The bench imports it.
- Strict schema and reply reading: `src/agent/actions.ts`, next to the zod union they mirror.
- What the model is shown: `src/agent/view.ts`, wired in `loop.ts`.
- Cache memory and refill decisions: `src/agent/skills/fillForm.ts`. The shared action path and its calls: `loop.ts`.
- Stack profiles: TypeScript and vitest; LLM rules (model output untrusted, zod is the only gate, code decides every value and verdict). No React, no Supabase.

## 5. Slices, regions and merge order

| Slice | File | ACs |
|---|---|---|
| 1. Strict answer, effort, one chooser | `.factory/sprint4/slices/1-strict-effort-chooser.md` | AC7, AC8, AC9, AC12, AC13, cassette fingerprint fix |
| 2. Narrower screen | `.factory/sprint4/slices/2-narrow-view.md` | AC1, AC2, AC3, AC4, AC5, AC6 |
| 3. Action cache | `.factory/sprint4/slices/3-action-cache.md` | AC10, AC11 |
| Foreman | none | Baseline (section 8), AC14 check, AC15 after-run, AC16 |

**The cassette-fingerprint fix belongs to slice 1.**

All three slices must edit `loop.ts`. The file cannot be split without a refactor the PRD does not ask for, so the regions are fixed:

| loop.ts region (3a working tree) | Owner |
|---|---|
| `Choose`/`TurnOptions` types; `here`; `replanNext` (set at the replan, cleared after `choose`) | slice 1, FIRST commit ("seam") |
| `firstTurn`, `seenKeys`, `schema` const, effort constants, the `choose(prompt, {...})` call, `agentAction.safeParse(fromReply(...))` | slice 1 |
| snapshot → `tree` (~286-293), the prompt's last two lines (~317-319), the change-block line, widen flags in the `ctx.didNotResolve` reassignment (~389-392) and the `stop` lines (~394-395) | slice 2 |
| `Ctx.screen`, `SkillHandler.codeFill/reuse`, `actOn` extraction (~415-499), `codeFills` after the plan's `handler.act` (~411), the `reuse` call after `afterSnapshot` (~297) | slice 3 |

**Parallel build.** Slice 1 commits the seam first (types plus `here` plus `replanNext`, about 8 lines, tests green). Slices 2 and 3 branch from that commit. After that all three run in parallel.

**Merge order: 1 → 2 → 3.**
- Rebase 2 on 1 before it merges.
- Rebase 3 on 2. Slice 3's `reuse` line sits right after `afterSnapshot`, next to slice 2's hunk; it is a textual neighbour only.
- 2 and 3 share no file except `loop.ts`. 1 and 3 share none except `loop.ts`. Slice 2 only reads `lastTarget`, which `actOn` keeps setting.

## 6. Deliberate simplifications and defaults (PRD readings)

- **AC10 scope.** Code fills only typeable fields (text, email, tel, url, number, search, date, time, textarea) and native `<select>`s.
  - Checkboxes and radios stay with the model. Code cannot tell "tick" from "leave", or which radio the goal means, and the playbook's "list every visible input" puts all of them in the plan. The booking fixture has radios.
  - Custom lists (role combobox, kind "other") also stay with the model.
  - Every such field is still in "Still to fill" feedback, so the model does it next turn.
- **AC5 stop.** Today `stop` always ends the loop call. Here a stop on a narrowed view (form or dialog) gets one widen turn first. A stop on a whole view is exactly today's path. The first turn of a resumed call has no last field action, so outside a dialog it shows the whole page anyway.
- **AC5 widen = today's tree, unfiltered.** It is the recovery path, so it hides nothing, including plain-text blockers. Every other turn uses AC3's filter.
- **AC5 trigger set.** It is `ctx.didNotResolve`, which covers no unique visible target and not interactable. It also covers the skip-link, dialog-behind and action-timeout refusals and a plan with no visible fields. The superset costs one whole-page turn at most.
- **AC1 reverts 3a commit `a0248d3`.** That commit added "the page behind the dialog" to every dialog turn "so flows that read it still work". No test needs it: `agentWander`'s dialog test reads only the marker line and the refusal. A flow that must read the page behind gets it on the widen turn after its first refused or unresolved proposal.
- **AC11 trigger.** The trigger is "this screen key has remembered fields that are filled but now empty", not "the key changed". A server that re-renders the same form keeps the same key.
- **AC12 scope (PL ruling 7).** Effort is sent only for the general and fill-form skills (`task.kind === "general" || task.kind === "fill_form"`). The upload skill (the Salesforce path, not measured) sends no `effort`, so it keeps the configured effort. The strict schema still goes on every agent turn, upload included.
- **AC12 "first turn after an answer or hand-back".** This is the first iteration of each `runAgentTask` call. Every resume re-enters the loop. `seenKeys` is a loop local, so a resumed call may treat a known screen as new once: one extra "medium" turn.
- **Fingerprint scope.** Covered: every `.ts` in `src/llm`, plus `src/stages/salesforcePdfTrial.ts`, `networkSettle.ts`, `testData.ts`, `nativePdfForm.ts` and `src/schema/appModel.ts`. These are the non-agent files the agent imports that shape the prompt, the page, or the call. Not covered: all 56 stage files. Covering them would mark cassettes stale on every generator edit and force a paid re-record.

## 7. Existing tests that change

None is weakened. Each change follows from an approved AC.
- **`tests/agentWander.test.ts`, "a secret across the 16,000-character cut is redacted before the cut"** (slice 2).
  - Why: AC3 drops the 500 paragraphs, so `prompts[0]` no longer holds the cut marker or `[hidden]`.
  - Change: those two assertions move to `s.trial!.screens[0]`, the evidence, which keeps today's cut and redaction. The `not.toContain(LONGSECRET...)` assertion stays on every prompt.
- **`tests/agentWander.test.ts`, "a huge dialog is cut to 8000 characters"** (slice 2).
  - Why: AC1 removes the "(the page behind the dialog" marker it splits on, and AC3 drops the `<li>` text.
  - Change: the `MODAL` fixture's items become `<li><button type="button">Item number i …</button></li>` so they survive AC3. The split takes the tree to its end. Both assertions (≤ 8,100 characters, "(dialog continues)") stay. Add: no "page behind the dialog" text.
- **Possibly** (slice 3): choosers in `generalAgent`, `formFillTrial`, `formFillReview`, `interactiveAgent` and `reviewFixes` tests that answer by turn number with a fill right after a plan.
  - Why: after AC10 those fill prompts never reach the chooser.
  - Change: only the chooser script changes, to read the `Progress` line as `intakeSteps` already does. Every verdict, event, step and saved-test assertion stays.
  - Any other failure is a slice bug.
- **Expected unchanged:**
  - `tests/bench.test.ts:181`: missing folders and files are skipped in a temp root.
  - `tests/llmClient.test.ts` and `tests/azureOpenAI.test.ts`: no turn options means today's exact body.
  - `purchaseGuard.test.ts:192`: a checkbox, which code never fills.
  - 3a's wander dialog test: the marker still opens the tree, because the change block sits above it.

## 8. Baseline procedure (Foreman, before any Sprint 4 code)

1. **Base.** On `prototype/recorder-browser-worker`:
   - merge 3a slices 1, 2, 3;
   - **P2a check around the scorecard merge.** That branch's own base is `69763b5`, which predates the purchase guard.
     - Before merging it, record the prototype head: `PRE=$(git rev-parse HEAD)`.
     - Merge `agent/sprint3-scorecard`.
     - Run this; the output must be empty, because the scorecard has no reason to touch these files:
       `git diff --stat $PRE..HEAD -- src/agent/purchaseGuard.ts src/agent/secrets.ts src/agent/checks.ts src/agent/guards.ts src/agent/skills/general.ts src/agent/loop.ts 'tests/purchaseGuard*.test.ts'`
     - Run `npx vitest run tests/purchaseGuard` and see it pass.
     - If any of these fails, fix the merge before going on.
   - **3a twins on the bench (PRD P2, PL ruling 8).** This happens after the scorecard merge and before step 3's re-record.
     - Owner: one Developer (Sonnet) task, scheduled by the Foreman. The Architect reviews it.
     - Scope: add to `src/bench/tasks.ts` only the 3a AC18 twins that run offline with no person, each expected Failed.
     - Leave out any twin that needs a person, a sign-in, an OTP or a public site. No other bench change.
   - commit;
   - run `npx vitest run`, `npx tsc --noEmit`, `npm run web:typecheck` and `npm run web:build`. All must be green. Re-run the known load-timeout files alone.
2. **Settings.** The worktrees have only `.env.example`, and `npm run bench` reads `.env` from the current folder.
   - Copy the Azure lines (`LLM_PROVIDER=azure`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT`, any `AZURE_OPENAI_REASONING_EFFORT`) from the main checkout's `.env` into this checkout's `.env`.
   - Never commit it. Check with `git status`.
3. **Re-record.** Run `npm run bench -- --live --record`.
4. **Offline check.** Run `npm run bench`. It must exit 0. Exit 3 means stale or missing recordings: fix that before going on. Commit the cassettes.
5. **Reply length per kind (AC15).** Run this from the repo root, before step 6, because the after-run overwrites the cassettes:
   ```
   node -e "const fs=require('fs'),d='src/bench/cassettes/',g={};for(const f of fs.readdirSync(d))for(const c of JSON.parse(fs.readFileSync(d+f,'utf8')).calls){let k='unparsed',n=c.content.length;try{let v=JSON.parse(c.content);if(v&&typeof v==='object'&&Object.keys(v).length===1&&v.a){v=v.a;n-=6}k=v.action||'other'}catch{}(g[k]??=[]).push(n)}for(const k in g)console.log(k,g[k].length,(g[k].reduce((a,b)=>a+b,0)/g[k].length).toFixed(1))"
   ```
6. **Live baseline.** Check that no agent run is active on port 3001; the bench runs in-process and does not need the server. Then run `npm run bench -- --live --repeats 3`. Keep the results file it prints ("Saved ...").
7. **Write `.factory/sprint4/baseline.md`** with:
   - commit and date;
   - the per-task table and totals (as expected, passes on expected-Passed tasks, false passes, average calls, tokens, turns, questions, time);
   - fixture-set and public-set subtotals;
   - the step-5 table.

**After-run.** On the Sprint 4 merge commit, repeat steps 2 to 6. Write `.factory/sprint4/after.md` with the before/after table and AC15's gates. Then check AC14:
```
git diff --stat <baseline commit>..HEAD -- src/agent/purchaseGuard.ts src/agent/secrets.ts src/agent/skills/general.ts src/agent/checks.ts src/agent/guards.ts src/llm/backoff.ts
```
The output must be empty.

**If the fixture token target is missed (PL ruling 2).**
1. Repeat the after-run once (steps 2 to 6) with the schema not passed. That is one line in `loop.ts`: drop `schema` from the `choose(...)` options. Keep the AC8 fallback and the effort path as they are.
2. Record both after-tables in `after.md`: with the schema and without it.
3. If the no-schema run meets AC15's token targets with no fewer passes (summed, and per task within one repeat) and zero false passes, ship that variant.
4. If neither run meets the targets, the targets stay as they are. Send both tables to the Product Lead and the user, and do not ship a variant on its numbers alone.

## 9. PRD conflicts and risks for the Foreman

1. **AC15's reply-length gate is confounded by AC10.** AC10 removes the short post-plan fill replies, so the average reply grows with no format change at all; plans are about 230 characters, fills about 55. The strict root also needs a wrapper (`{"a":…}`, +6 characters, about 12% of a 48-character click).
   - Proposal: compare per action kind with the 6-character wrapper removed, which is what step 5's script prints.
   - The Product Lead should confirm this reading.
2. **The strict schema adds about 500 prompt tokens to every agent call**, because the schema counts as input. On small fixture pages that is a real part of each call, and the fixture token target is 30%.
   - It is offset by fewer calls (AC10) and minimal reasoning (AC12), but the margin is thin.
   - Resolved (PL ruling 2): the procedure for a missed target is in section 8, after the after-run.
3. **AC5 "stop" is a behaviour change (Architect's reading, needs the Product Lead's yes).** Today a stop always ends the loop call. Here a stop on a narrowed view (form or dialog) gets one whole-page turn first. A stop on a whole view is unchanged. If the Product Lead declines, slice 2 drops that one branch, and AC5's stop case is then met only by a resumed call's first turn.
4. **AC11's example, "a server-side error that clears the form", would end the run Failed first.** That is 3a's error detection (an HTTP ≥ 400, a new alert or error words) and AC6 keeps it.
   - So the AC11 fixture re-renders the form empty with a neutral line ("Your session expired. Please enter your details again.") and HTTP 200.
   - The cache path is the same either way.
5. **AC1 reverts 3a's `a0248d3`** (page behind the dialog). See section 6. If a live flow needs it, the widen turn gives it back.
6. **AC10 "every planned field" is narrowed** to typeable fields and native selects. See section 6. Checkboxes and radios stay with the model for correctness.
7. **AC12 and the upload skill. Resolved (PL ruling 7).** Effort is sent only for the general and fill-form skills. The upload skill keeps its configured effort; it still gets the strict schema.
8. **P2: the 3a twins on the bench. Owner set (PL ruling 8).** See section 8 step 1.
9. **Pre-sprint merge risk. Covered by P2a (PL ruling 9).** See the check in section 8 step 1. AC14's diff starts at the baseline commit, so P2a is the only guard on the scorecard merge.
