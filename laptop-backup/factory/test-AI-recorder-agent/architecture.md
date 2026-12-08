# Architecture: Sprint 3a "End result works"

Date: 2026-12-02. Base: `prototype/recorder-browser-worker` with `fix/purchase-guard` merged first. Every line number below is on the merged base (loop.ts lines come from `git show fix/purchase-guard:src/agent/loop.ts`).

## 1. Reuse list (reuse before write)

| Need | Already there | Where |
|---|---|---|
| Proof rule, false before the agent's own click and true after | `track()`, `proven()`, `t.act`, `t.navigated` | `src/agent/skills/general.ts:96-115` |
| Check evaluation with the replay's own matchers | `evaluateCheck`, `waitForChecks`, `describeCheck` | `src/agent/checks.ts:98-157` |
| Saved assertions from a check, with `{{uid}}` put back | `checkEvents`, `pass(ctx, results, extra, note, shown)` | `checks.ts:170`, `general.ts:82-89` |
| Echo refusal (a text that only repeats typed input) | `echoed` | `checks.ts:139` |
| Error words, signal texts | `errorWords`, `signalTexts` | `src/agent/skills/fillForm.ts:140-142` |
| "New since the last action" body lines | `fresh()`, `bodyLines` | `general.ts:23, 69-72` |
| Confirm question plumbing (needs_input, wait timeout, Inconclusive when unanswered) | `run.confirm`, `resolveConfirm`, `startTrialRun.waiting()` | `general.ts:163-195`, `src/server/recorderSessions.ts` startTrialRun |
| Answer route and storage | `POST /api/recordings/:id/answer`, `answerTrial`, `t.answers` | `src/server/index.ts:2824`, `recorderSessions.ts` answerTrial |
| Checks sent with the start request (already validated and refused when already true) | `pdfTask.checks`, `runPdfTrial` lines 75-87 | `src/stages/salesforcePdfTrial.ts` |
| Check editor rows | `Row`, `TYPES`, `blank`, `describe` | `web/src/pages/agentic/components/ChecksCard.tsx` |
| Question card with focus, buttons and keyboard access | `QuestionCard` | `web/src/pages/agentic/components/AgentRunView.tsx:28-62` |
| Stuck card and pause path | `StuckError`, loop `catch`, `state.stuckReason`, `pauseTrial` | `src/agent/guards.ts:78`, `loop.ts:433-442` |
| No-progress guards | `NoProgress`, `FailureTracker`, `screenSignals`, `formShows` | `guards.ts:80-151` |
| Page-side code that survives tsx (`__name` trap, TD-40) | string or `new Function` bodies, no named inner functions | `loop.ts:165` (`OTP_WALL`), `identity.ts:18` (`READ_FACTS`) |
| A unique, stable address for a control, checked on the live page | `stableIdentity`, `identityCandidates`, `resolvesToOnly` | `src/agent/identity.ts` |
| Per-control saved address plumbing | `ctx.identity`, `ctx.emit` adds `css` | `loop.ts:232-241, 389` |
| Goal-named values for a control | `valuesNamed`, `answersIn` | `fillForm.ts:63, 105` |
| Ask the person a question about a field | `askWhichOption` pattern (kind "ask") | `fillForm.ts:108` |
| Generic value per field kind | `formFieldValue` (left untouched, shared with the Salesforce pipeline) | `src/stages/testData.ts:66` |
| Purchase step recognition | `purchaseNamed`, `completesOrder` (not needed; see section 6) | `src/agent/purchaseGuard.ts` |
| Fixture pattern: local HTML server, scripted chooser, `run`/`settled`/`finalSteps`, replay via `recordingIr`+`generateSpec`+`runSpec` | `tests/generalAgent.test.ts:1-200` | copy the pattern; do not share fixtures across slices |

Nothing new is added to `package.json`. No Supabase migration. No Azure setting. No model call is added anywhere.

## 2. Files and modules touched

| File | Slice | What changes |
|---|---|---|
| `src/agent/checks.ts` | 1 | New pure helpers: `Shot`, `movedOn`, `resultCandidates`, `heldIn`; page reader `errorTexts` |
| `src/agent/skills/general.ts` | 1 | `snap`, `track`, `siteError`, `finishDone`, `resolveConfirm`, `stopMeansDone`, `prompt` checks line |
| `src/stages/salesforcePdfTrial.ts` | 1 | `pdfTask.proposeChecks` (optional); `proposeChecks` only when asked; `PdfRun.confirm` and `PdfRun.track` shapes |
| `src/stages/liveStoreTrial.ts` | 1 | `trialState()` gains optional fields (all of them, including slice 2's `goalSteps`) |
| `src/server/recorderSessions.ts` | 1 | `answerTrial` gains `ticked` and validates it |
| `src/server/index.ts` | 1 | answer route reads optional `ticked` |
| `web/src/pages/record/recorderApi.ts` | 1 | types: question candidates, goal steps, `answerTrial(..., ticked?)`, `startRecording` pdfTask `checks?` |
| `web/src/pages/agentic/AgenticPage.tsx` | 1 | holds the optional typed checks and sends them with the start |
| `web/src/pages/agentic/components/AgentStartForm.tsx` | 1 | optional "I know what success looks like" disclosure with the check editor |
| `web/src/pages/agentic/components/ChecksCard.tsx` | 1 | export the row editor; empty-state copy |
| `web/src/pages/agentic/components/AgentRunView.tsx` | 1 | `QuestionCard` tick mode; goal-step ticks in the Steps panel |
| `src/agent/guards.ts` | 2 | `screenKey`, quiet window, `ClickRepeats`, `clickEffect`, `targetKey`, `blockers`, `modalScope`; `NoProgress` gains `acted()`; `FailureTracker.failed` keyed by screen key |
| `src/agent/loop.ts` | 2 (3: one line) | dialog-first snapshot, cut notice, outside-dialog refusal, click effect, re-plan, goal steps, stuck text |
| `src/agent/actions.ts` | 2 | `plan.steps` optional; `plan.fields` may be empty |
| `skills/general/SKILL.md` | 2 | steps, dialog and done lines |
| `src/agent/skills/fillForm.ts` | 3 | `fieldValue`; `describeField` reads placeholder, inputMode, pattern; ask when a known format has no value |
| `src/agent/identity.ts` | 3 | `priceFreeIdentity` |
| Tests | 1: `tests/generalAgent.test.ts`; 2: new `tests/agentWander.test.ts`; 3: new `tests/agentValues.test.ts` | one test file per slice |

`public/app.js` has no agent confirm card (checked), so it is not touched.

## 3. Interfaces

### 3.1 Check offer (slice 1, `src/agent/checks.ts`)

```ts
/** One saved reading of the page. `aria` is the whole body's ariaSnapshot (not cut), `errs` is errorTexts(page). */
export type Shot = { url: string; body: string; aria: string; errs: string[] };

export type ResultCandidate = {
  id: string;                         // "c1", "c2"... stable within one offer
  kind: "url" | "heading" | "text";
  label: string;                      // what the person reads, e.g. 'Heading "Order received!"', 'Address contains "#done"'
  check: SuccessCheck;                // url_contains | element_visible(role "heading") | text_visible; uid already replaced by {{uid}}
};
export type CheckOffer = { question: string; candidates: ResultCandidate[]; evidence: string[] };

/** In the page (string body, no named inner functions): visible text of role=alert, of messages tied to aria-invalid fields,
 *  "<field name>: <validationMessage>" for each :invalid field that has a non-empty value (an empty required field is :invalid from the start and is not an error), and of elements whose class or id contains err|error|invalid|warn. */
export async function errorTexts(page: Page): Promise<string[]>;

/** Pure. The page moved on since `before`: the URL (path, query or hash) changed, or the clicked control's line
 *  (button|link|tab|menuitem|option "clicked") appears fewer times in now.aria, or a dialog / named region line that was not
 *  in before.aria now holds a heading line in its indented block. */
export function movedOn(before: Shot, now: Shot, clicked?: string): boolean;

/** Pure. Candidates from what is new in `now` against BOTH `before` and `first`:
 *  - url: the new hash ("#done") when the hash changed, else the last path segment not in before's path ("/checkout-complete.html");
 *         refused when it contains a digit or the run uid.
 *  - heading: each `heading "X"` line in now.aria absent from before.aria and first.aria.
 *  - text: up to 3 new body lines (not in before.body nor first.body).
 *  Any candidate whose text, after uid -> {{uid}}, still has a digit is dropped; id-like tokens (letters/digits with 3+ digits,
 *  e.g. "SM-1042") from new lines go to `evidence` only. Max 4 candidates, headings and url first. */
export function resultCandidates(before: Shot, now: Shot, first: Shot, uid: string): { candidates: ResultCandidate[]; evidence: string[] };

/** Pure. Whether a check held in a saved Shot: url_contains on shot.url, element_visible heading on a `heading "name"` aria line,
 *  text_visible on shot.body. Used for "false before the action" and "false on the first screen". */
export function heldIn(check: SuccessCheck, shot: Shot, tokens: RunTokenContext): boolean;
```

### 3.2 Run state (internal, slice 1, `src/stages/salesforcePdfTrial.ts`)

```ts
pdfTask: gains  proposeChecks: z.boolean().optional()     // opt-in to the old turn-0 proposal; absent = start at once
PdfRun.confirm: { question: string; candidates: ResultCandidate[]; evidence: string[]; from: number }   // replaces { text, question }; internal, not a route shape
                // from = state.answers.length when the offer was made; resolveConfirm reads only answers.slice(from) (G3-1 L7). Frozen.
PdfRun.track:   gains  first: Shot; aria: string; errs: string[];
                act?: { body; url; signals; aria: string; errs: string[]; clicked?: string }   // clicked = name from the loop's own action log line
```

### 3.3 Trial state returned by `GET /api/recordings/:id` (only optional fields gained, slice 1, `liveStoreTrial.ts`)

```ts
question?: { kind: "ask" | "stuck" | "confirm" | "purchase"; text: string; options: string[];
             candidates?: { id: string; kind: "url" | "heading" | "text"; label: string }[];   // confirm only; never the check object
             evidence?: string[] }                                                              // confirm only, e.g. 'Order "SM-1042" shown'
answers: { question: string; answer: string; ticked?: string[] }[]
goalSteps?: { name: string; done: boolean }[]      // written by slice 2 (loop), declared and rendered by slice 1
```

### 3.4 Route (slice 1)

`POST /api/recordings/:id/answer` body gains optional `ticked?: string[]` (max 4 ids, each `/^c\d$/`). The route rejects a non-array or bad ids with 400. `answerTrial(s, answer, remember = false, choose?, ticked?: string[])`.

Server rules for a `confirm` question that has candidates (decided in `answerTrial`, re-checked in `resolveConfirm`):
- every ticked id is one of the question's candidate ids, else 400 "Tick only the items shown.";
- `ticked` non-empty needs at least one `url` or `heading` id, else 400 "Tick at least one heading or address.";
- an empty `ticked` (any answer text, "None of these", "No", "Yes") means none: the run ends Failed "You said this was not the expected result."

### 3.5 Model action (slice 2, `actions.ts`)

`plan` gains `steps: z.array(z.string().trim().min(1).max(60)).max(8).optional()`; `fields` becomes `.max(30).default([])` (no `min(1)`). A discriminated union cannot hold a refine, so the loop checks it: a plan with neither fields nor steps is an invalid reply (`invalid.bad`, feedback "A plan needs fields or steps."); a plan with steps and no fields is noted and never reaches the handler; `needPlan` is cleared only by a plan with at least one field. The fill-form "opens with a plan" rule is unchanged.

### 3.6 Guards (slice 2, `guards.ts`)

```ts
export async function startQuiet(page: Page): Promise<void>;     // installs (once per document) a MutationObserver; marks data-tb-volatile on text that changes while quiet
export async function endQuiet(page: Page): Promise<void>;
/** origin+pathname+hash with digits as "#", the open modal's heading, visible field names, h1/h2 not inside
 *  [aria-live], [role=marquee|timer|status], [aria-roledescription=carousel] or a data-tb-volatile element. */
export async function screenKey(page: Page): Promise<{ key: string; label: string }>;   // label = path+hash and main heading, for re-plan text
export const targetKey = (role: string, name: string) => string;   // name with currency amounts and digits replaced by "#"
export async function clickEffect(page: Page, target: Locator): Promise<{ digest: string; container: ElementHandle | null }>;
export async function effectNow(page: Page, container: ElementHandle | null): Promise<string>;  // same digest after the settle; a detached container counts as changed
export class ClickRepeats { before(key: string): void /* throws StuckError on a 3rd try after 2 ineffective */; after(key: string, effective: boolean, blocked = ""): string /* feedback or ""; blocked = nearby blocker text */ }
export async function modalScope(page: Page): Promise<Locator | null>;   // the open dialog[open]:modal or visible [aria-modal=true]
export async function blockers(page: Page, near?: Locator): Promise<string[]>;   // searched inside the last target's section/form/main          // 'The button "X" is disabled. The page says "Y".' (max 2)
NoProgress.visit(key: string, label: string): void                      // a turn after no own click: remember the screen
NoProgress.visited(): string[]                                          // labels, for the re-plan text
NoProgress.acted(key: string, label: string, counts = true): "new" | "" | "replan"   // "new" = first visit (ticks a goal step); 6 counted acted turns with no new key: "replan" once, then StuckError.
                                                                        // counts=false for a click that worked and stayed on the same screen (E1): ClickRepeats caps those.
FailureTracker.failed(url: string, snapshot: string, action: unknown)   // UNCHANGED signature (E3, settled at G4): the loop passes page.url() and screen.key as `snapshot`.
                                                                        // Keeping the URL keeps failures that differ only in query/digits apart; agentGuards.test.ts:63-67 stays as is.
```

### 3.7 Values and names (slice 3)

```ts
// fillForm.ts
export function fieldValue(goal: string, answers: { question: string; answer: string }[],
  f: FieldFacts)   // { label; purpose; type; maxLength?; minLength?; min?; max?; placeholder?; inputMode?; pattern?; secret?; patternFits?(typed): boolean }
  : string | undefined;   // undefined = known format with no value: the run asks. A secret box only ever gets the person's answer.
/** fieldValue with the site's `pattern` run by the browser (500 ms cap), never by a Node RegExp (ReDoS, G3-3). What the loop's plan path calls. */
export async function pageFieldValue(page: Page, goal: string, answers: { question: string; answer: string }[], f: FieldFacts): Promise<string | undefined>;
// identity.ts
export async function priceFreeIdentity(page: Page, target: Locator, role: string, name: string): Promise<string | null>;
/** The one call in loop.ts (`ctx.identity = await controlIdentity(...)`): price-free address when the name holds an amount, else stableIdentity when total > 1. */
export async function controlIdentity(page: Page, target: Locator, role: string, name: string, total: number): Promise<{ role: string; name: string; css: string | null } | undefined>;
```

## 4. Where new code lives

- Verdict-side pure logic: `src/agent/checks.ts` (next to `evaluateCheck`, so a run and its replay use one vocabulary).
- Verdict decisions: `src/agent/skills/general.ts` only. The loop never decides a verdict.
- Wandering guards: `src/agent/guards.ts`; their wiring: `src/agent/loop.ts`.
- Field values: `src/agent/skills/fillForm.ts` (agent only; `testData.ts` stays as is).
- Saved addresses: `src/agent/identity.ts`.
- UI: the three existing agentic components; no new component file, no new CSS class unless an existing `rx-ag-*` class cannot do it.

Stack profiles: React (web/), LLM rules (model output untrusted, prompts in `skills/*/SKILL.md`, code decides every verdict, tick and value). Supabase: none.

## 5. Slices and AC map

| Slice | File | ACs |
|---|---|---|
| 1. Result offer | `.factory/slices/1-result-offer.md` | AC1, AC2, AC3, AC4, AC5, AC6, AC7, AC8; AC18 twins: Hindi error, unserved PIN, `#done` by navigate, heading on first screen; AC19 for its files |
| 2. No wandering and goal steps | `.factory/slices/2-no-wandering.md` | AC9, AC10, AC11, AC12, AC13, AC16; AC18 twins: below minimum with Continue disabled, dead "+"; AC19 for its files |
| 3. Values and saved names | `.factory/slices/3-values-and-names.md` | AC14, AC15; AC18 twin: no PIN with placeholder "e.g. city"; AC19 for its files |
| Foreman / person | none | AC17 (live runs by the person), AC19 full suite after all merges |

Shared code goes to slice 1, built first: every new trial-state and web type (`question.candidates`, `question.evidence`, `answers[].ticked`, `goalSteps`) and every web change, including the step ticks slice 2 fills in. Slice 2 and slice 3 touch no web file and no `liveStoreTrial.ts`.

### Parallel build and merge order

The three slices can be built at the same time in separate worktrees. Merge in order 1, 2, 3.
- 1 and 2 share no file. Slice 2 writes `state.goalSteps`, which slice 1 declares. So slice 1's FIRST commit is types only (`liveStoreTrial.ts` `trialState()` fields and the `recorderApi.ts` type line), and slice 2's worktree branches from that commit. After that the two run in parallel; rebase 2 on 1 before merge.
- 2 and 3 share `src/agent/loop.ts`: slice 3 changes only the `ctx.identity = ...` line (merged base line 389) and one import. Slice 2 must not edit that line. Rebase 3 on 2.
- 1 and 3 share no file (slice 1 imports `errorWords`/`signalTexts` from `fillForm.ts` but does not edit it).

## 6. Deliberate simplifications

- Goal steps tick in order: each own click or submit that reaches a screen key not seen before ticks the next unticked step. No `purchaseNamed` final-step rule; no verdict reads a tick, so the simpler rule is enough. Add a final-step rule only if live runs show early ticks confusing people.
- `proposeChecks` is kept behind the opt-in `pdfTask.proposeChecks` so its tests and API callers keep working; the UI never sends it. Delete it once nothing uses it.
- A text candidate is offered but can never pass alone. Order numbers are evidence only (no pattern check type in 3a).
- Lazier screen key considered and rejected: URL + dialog + fields only, with no headings. It would make a search-results view equal to the home page and trip `NoProgress` on real flows.
- Known ceiling: a heading inside an unmarked carousel that rotates right after the action can be offered as a candidate. `resolveConfirm` re-reads it (must be true now), and the person must tick it; the replay could still be flaky. Upgrade path: drop candidates inside `data-tb-volatile` (slice 2's marker) once both slices are in.

## 7. Conflicts with fix/purchase-guard

Slices start after it merges. If that branch is revised again, these files are likely to conflict:
- `src/agent/loop.ts`: the purchase block at merged lines 380-386 and the held-submit block at 411-418 sit inside the target `try` that slice 2 changes (click effect, dialog refusal) and next to slice 3's identity line 389.
- `src/server/recorderSessions.ts`: `answerTrial` (purchase branch added the `purchase` kind branch; slice 1 adds `ticked`), `startTrialRun.waiting()`, `pauseTrial`.
- `src/agent/skills/general.ts`: `pickCustom`, the `navigate` and `pick` branches (purchase); slice 1 changes `finishDone`, `resolveConfirm`, `track`, `siteError`, `stopMeansDone`, `prompt` (separate functions, low risk).
- `src/stages/liveStoreTrial.ts`: `trialState()` (purchase added `testSiteHost` and the `purchase` kind; slice 1 adds fields).
- `web/src/pages/record/recorderApi.ts`: the one-line `trial` type (both edit it).
- `web/src/pages/agentic/components/AgentRunView.tsx` (`QuestionCard`) and `AgentStartForm.tsx` (Test site block).
- `purchaseGuard.ts` itself is not touched by any slice. The literal NUL byte (D4) is fixed on that branch by commit 984965a: verified 2026-12-02, `git show fix/purchase-guard:src/agent/purchaseGuard.ts` holds 0 NUL bytes.

## 8. Tests the PRD did not name that must change

These follow directly from approved ACs; none is weakened. The Foreman should confirm them with the Product Lead.
- `tests/generalAgent.test.ts:534`: named in AC5 (plain new text next to a still-visible Send button becomes the stuck card).
- `tests/generalAgent.test.ts:285` (fixture (a), "Yes passes"): AC4 says a bare Yes never passes. It becomes: the offer lists the heading "Thanks, we have your application", the test ticks it, the run passes, the saved assertion is the heading, and the replay still passes. Stronger than before.
- `tests/generalAgent.test.ts:254` and `:515`: they rely on the turn-0 proposal, which AC1 makes non-default. Their `start()` gains `proposeChecks: true`; every assertion stays.
- `tests/generalAgent.test.ts:313` ("No" fails) and `:326` (timeout) should pass unchanged; if wording differs, keep the old wording in code.

## 9. Settled at G4 (2026-12-03, all three slices merged)

- **E1 (Foreman, slice 2):** a click that worked and stayed on the same screen is not counted by `NoProgress.acted`; `ClickRepeats` caps it. As built.
- **E2 (Foreman: keep):** the stuck card keeps two text shapes in `loop.ts` catch. With field errors on screen: `"I'm stuck. The page shows: <errors>."` (the old opening that `tests/interactiveAgent.test.ts:225` pins), then blockers and goal step. Without: `"I'm stuck." + err.message`, blockers, last 3 actions, goal step. Both are redacted, then capped at 560 characters. `stuckReason` carries `err.message` in both. Unifying them needs a test change outside a slice; not planned.
- **E3 (Foreman: leave as is):** `FailureTracker.failed(url, snapshot, action)` keeps its signature; section 3.6 now says so. The loop passes `screen.key` as the snapshot.
- **E4 (deferred to Sprint 4):** with a modal open, the prompt holds the dialog's tree (capped at 8000) and then the whole page tree (capped at 16000), which contains the dialog again. Clicks behind the dialog are refused in code, so this costs tokens only. Sprint 4 (token budget) should send the page behind the dialog as a short outline or drop the dialog's lines from it.
- **Frozen types gained:** `PdfRun.confirm.from` (3.2), `NoProgress.visit/visited`, `acted(..., counts)` returning `"new"`, `ClickRepeats.after(..., blocked)` (3.6), `FieldFacts`, `pageFieldValue`, `controlIdentity` (3.7).
- **Cross-slice seams checked:** slice 1's `finishDone` throws slice 2's `StuckError` when the page did not move on but shows new text; the loop's catch turns it into the stuck card (AC5). The answer to the result offer is resolved in `afterSnapshot` (`run.confirm` -> `resolveConfirm`), which returns before the loop reads a screen key or calls `NoProgress`/`ClickRepeats.before`, so a run that reached its result page and said done cannot be stopped as wandering while the person decides. Slice 3's values reach fills through the handler only after slice 2's dialog refusal has allowed the target.
- **Known small duplication left on purpose:** currency-amount regexes in `purchaseGuard.ts` (amount, TOTAL), `guards.ts` `targetKey`, and `identity.ts` `PRICE`. Each answers a different question (is this a purchase, which repeat key, which name pattern); merging them would couple three slices' behaviour. Revisit if a fourth copy appears.
