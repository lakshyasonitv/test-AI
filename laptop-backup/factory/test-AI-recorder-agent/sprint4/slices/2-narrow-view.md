# Slice 2: Narrower screen, and what changed

Builder: Developer (Sonnet). Review: Architect.
Base: branch from slice 1's FIRST commit (the seam). Rebase on slice 1 before merge. Merges second.

## Goal
The model sees only what matters for its next step:
- an open dialog alone;
- the form it is filling, with the page's headings and alerts;
- otherwise the page, with interactive lines only.

Every turn after an action says what changed. After a failed proposal, a re-plan, or a stop on a narrowed view, one turn shows today's full screen. Nothing that decides a verdict, resolves a target or guards a purchase reads the narrowed view.

## ACs covered
AC1, AC2, AC3, AC4, AC5, AC6. AC16 for its files.

## Files it may touch
- `src/agent/view.ts` (new)
- `src/agent/loop.ts`, only these parts:
  - the snapshot → `tree` block (3a: `const modal = await modalScope(page)` … `const tree = …`);
  - the prompt's "Result of the last proposed action" and "Current accessibility tree" lines, plus one new change-block line placed between them;
  - the widen flag in the per-turn `ctx.didNotResolve = reason => { ... }`;
  - the two `stop` lines.

  Slice 3 owns the target block, the plan branch and the line after `afterSnapshot`.
- `tests/agentView.test.ts` (new)
- `tests/agentWander.test.ts` (only the two tests named in architecture section 7)

## Interfaces it must honor
architecture.md 3.6. It reads the seam's `here` (key and label) and `replanNext`, and 3a's `lastTarget`. It adds no field to `Ctx`, `TrialState` or any route or event.

## Behaviour
- **Keep the evidence as it is (AC6).** `whole` and `snapshot` stay exactly as they are; they feed `state.screens`, `afterSnapshot` and `hadControls`. Build one more string, `const shown = redactSecrets(whole, hidden)`. Every view and the change block come from `shown` or from `formView`, whose output is passed through `redactSecrets(..., hidden)`.
- **Widen flag (AC5).** Use `let widen = false` in function scope. It is set true:
  - in the per-turn `ctx.didNotResolve` (next to `failures.failed`);
  - when `replanNext` is true at prompt time;
  - when the model says `stop` and this turn's view was narrowed (dialog or form). In that case, `ctx.note("The whole page is shown again.")` and `continue` instead of the stop path.

  After the prompt is built, set `widen = false`. A stop on a whole view takes today's two lines unchanged.
- **View choice.** The order is: widen → dialog → form → page (architecture 3.6).
  - **Widen:** today's 3a tree, unfiltered.
  - **Dialog (AC1):** `"A dialog is open; close it to reach the page\n" + cut(interactiveOnly(dialogSnapshot), 8000, "(dialog continues)")`, with nothing after it.
  - **Form (AC2):** applies when `/^(Filled|Chose an option in|Ticked|Unticked) /.test(state.actions.at(-1) ?? "")` and `lastTarget` is set and `formView` returns text. `formView` filters each part with `interactiveOnly` itself and appends "(the page continues outside this form)" last, so the line is not filtered away. Use its text as it is.
  - `formView` removes every `data-tb-scope` mark before it returns.
  - **Page:** `cut(interactiveOnly(shown), 16000, "(page continues; scroll to see more)")`.
  - After any of these, apply 3a's skip-link filter as today.
- **`interactiveOnly` (AC3).** See architecture 3.6.
  - Use `INTERACTIVE_ROLES` from `src/schema/appModel.ts`, plus `alert` and `status`. The role is the first word after `- `.
  - A "shared" control is a role+name pair that occurs more than once among the kept control lines.
  - For each shared control, keep the nearest earlier text line. If no text line is found, keep nothing extra.
- **`changeBlock` (AC4).**
  - Keep `let prev: { key: string; text: string } | undefined` and `let actionsAtPrompt = 0`, and `scrolled` (3a).
  - The block appears when `prev` exists and either `state.actions.length > actionsAtPrompt` or the last turn scrolled.
  - Put it on its own prompt line, "What changed since your last action: " + block, before the "Current accessibility tree:" line.
  - After building the prompt: `prev = { key: here.key, text: shown }` and `actionsAtPrompt = state.actions.length`.
  - The three texts are exactly:
    - `"New screen: " + here.label`;
    - the `Added:` / `Gone:` lines, at most 15;
    - `"Nothing on the screen changed after your last action."`.
- **What stays the same.** The whole prompt still goes through `redactSecrets(..., hidden)`, and "Current accessibility tree:\n" stays the last section, because many tests split on it.

## Must NOT build
- No change to `snapshot`, `state.screens`, `screenSignals`, `afterSnapshot`, `FailureTracker`, `NoProgress`, `ClickRepeats`, target resolution, `modalScope`, `screenKey` or any guard (AC6).
- No edit to `guards.ts`, `checks.ts`, `general.ts`, `fillForm.ts`, `secrets.ts`, `purchaseGuard.ts` or any `SKILL.md`.
- No new text reader that bypasses redaction, and no `innerText` in the change block.
- No code fills, no cache, no effort (slices 1 and 3).

## Tests (`tests/agentView.test.ts`, local fixtures, scripted chooser that records every prompt)
- **Pure `interactiveOnly`:**
  - control lines and headings are kept;
  - an alert line and its child text are kept;
  - a paragraph next to a unique control is dropped;
  - for two "Add to cart" buttons, each one's nearest preceding product paragraph is kept;
  - `- /url:` lines and empty containers are dropped.
- **Pure `changeBlock`:** key change → "New screen: L"; same key with a new paragraph → "Added: …"; the paragraph is listed before eight new textbox-value lines; the 15-line cap holds; identical text → the "Nothing …" sentence.
- **AC1:** a page with 100 links and an open `showModal()` dialog holding a heading, a textbox and two buttons. `prompts[0]`'s tree has every dialog control and none of the 100 link names, and no "page behind" text.
- **AC2:** a form (3 textboxes and Submit) inside a page with a 60-link menu. The chooser plans, then fills one field (it reads Progress, so it works with or without slice 3). The prompt after the first fill has the form's controls, Submit, the page h1, and "(the page continues outside this form)", and none of the 60 menu link names.
  - **Twin:** a control outside the form with `form="f"` (for example the Submit button placed after `</form>`) appears in the form view.
- **AC3 shop:** six "Add to cart" buttons, each after a `<p>` product name. The goal names the third product, and the chooser picks `nth` from the product line it finds in the prompt. Each product name appears in the prompt, and the run clicks the third button (its card shows "Added").
  - **Second test:** a page paragraph not next to a shared-name control is absent from the prompt.
- **AC4:**
  - a click on "Show note" reveals `<p>Minimum order is ₹99</p>` with the same key; the next prompt's change block contains "Added: Minimum order is ₹99";
  - a secret never shows: use 3a's ECHO pattern (`tests/agentWander.test.ts`). A password box holds a value, and a click on "Show" reveals a paragraph echoing that value. Neither the change block nor any prompt contains the value. (Code never types a password: 3a's plan path refuses secret boxes.);
  - a click that changes nothing → the "Nothing …" sentence;
  - a click to a new page → "New screen: …".
- **AC5:** the needed "Continue" button sits outside the form. The scripted chooser names only what it sees in the tree:
  1. it plans and fills;
  2. while `button "Continue"` is absent from the tree, it proposes `click "Next"`, a name absent from the page, so the proposal is unresolved;
  3. the next prompt must be the whole, unfiltered tree, and it holds `button "Continue"`;
  4. the chooser clicks it and the run reaches its goal.
  - Plus: a `stop` on a form view gets one more prompt with the whole tree, and a second `stop` ends the run as today.
  - Plus: after a re-plan, the next prompt is whole.
- **AC6:** a twin with general checks, where after submit the error banner (`role=alert`, "Payment failed") is rendered outside the form. It ends Failed, never Passed.

Also run all of `tests/agentWander*.test.ts`, `tests/generalAgent.test.ts`, `tests/formFillTrial.test.ts`, `tests/customDropdown.test.ts`, `tests/agentReplay.test.ts`, `tests/livePdfTrial.test.ts`, `tests/trialReplay.test.ts`, `tests/trialSignIn.test.ts`, `tests/liveStoreTrial.test.ts` and `npx tsc --noEmit`. A scripted chooser that breaks because it read plain text that AC3 now drops: report it to the Architect before you edit it.
