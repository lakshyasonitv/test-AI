# Slice 3: Action cache (the plan fills its fields; a known screen refills itself)

Builder: Developer (Sonnet). Review: Architect.
Base: branch from slice 1's FIRST commit (the seam). Rebase on slice 2 before merge. Merges third.

## Goal
Once a plan is accepted, code fills every planned text field and native list on the screen in that same turn, through the exact path a model-proposed fill takes. When the run comes back to a screen whose remembered fields are now empty, code re-checks them live and refills them with no plan call. Values are always made by code. The memory holds no values and dies with the run.

## ACs covered
AC10, AC11. AC16 for its files.

## Files it may touch
- `src/agent/loop.ts`, only these parts:
  - `Ctx.screen` and the `SkillHandler.codeFill`/`reuse` declarations;
  - `ctx.screen = here.key` next to the seam's `here`;
  - extracting the target block (`const control = next as …` through its `catch`) into the local `actOn`;
  - `codeFills`, called after the plan's `handler.act`;
  - the `reuse` call right after `if (await handler.afterSnapshot(ctx, snapshot)) return;`.

  Keep 3a slice 3's `ctx.identity = …` line as it is inside `actOn`.
- `src/agent/skills/fillForm.ts`
- `tests/agentCache.test.ts` (new)
- Scripted choosers in existing tests, only as architecture section 7 allows (change the chooser script, never an assertion).

## Interfaces it must honor
architecture.md 3.7. `general.ts` stays at zero diff: it spreads `...base`, so it inherits `codeFill` and `reuse`. Code fills go through `handler.act` (general's own `act`, then base), exactly like a model reply.

## Behaviour
- **`actOn` (move, do not change).** The extracted function holds every check in today's order:
  - unique and visible, `nth`;
  - skip link, dialog-behind refusal, `isInteractable`;
  - the purchase guard for click, submit, upload and search+Enter;
  - `ctx.identity`, `lastTarget`, `lastBlockers`;
  - search, click (`ClickRepeats`, `clickEffect`, `submitsForm` guard);
  - `holdSubmit` around `handler.act` for fill, select, check and uncheck;
  - the action-failure catch;
  - the `ctx.identity = undefined` reset and the "Clicked"/"Searched using" step line.

  It returns `"return" | "continue" | "next"`, where `"next"` means the old fall-through. The main path calls it for the model's targeted action and maps the result to `return`/`continue` exactly as today.
- **`codeFill` in `fillFormHandler`.**
  - Go through `f.plan` in order and pick the first field that is not in `f.filled`.
  - It must be `isUniqueVisible` on the live page (`getByRole(role, { name, exact: true })`).
  - Map it: `kind === "select"` → `{ action: "select", role, name }`; a typeable kind other than `"other"` → `{ action: "fill", role, name }`. Skip any other field (checkbox, radio, custom list, file) and look at the next one.
  - Return the action, or `undefined`.
- **Code fills after a plan (AC10).**
  - Run them right after the plan's `handler.act(...)` returns "continue", in the same turn. If `codeFills()` returns true (a question, a purchase hold or a finish), `return`. Then `continue`, so the turn ends with no further model call.
  - The first field that fails, is refused or asks stops the fills. The model sees the feedback that path already left in `ctx.feedback` or `state.detail` on the next turn. A repeated key means the last fill did not land.
  - Never click, submit, pick, upload, navigate or say done by code.
- **Remember (AC11).** In `fillFormHandler.act`, right after `if (!f.filled.includes(key)) f.filled.push(key);` on the fill/select/check path, add `{ role, name, purpose, kind }` once to `f.screens[ctx.screen]` when `ctx.screen` is set. Never the token or value.
- **Reuse (AC11).** Follow the `reuse` steps in architecture 3.7.
  - "Empty" is read in the page by a string or `new Function` body (TD-40): `value === ""` for input, textarea and select.
  - A failed re-check deletes `f.screens[ctx.screen]`.
  - In the loop: `if (await handler.reuse?.(ctx)) { await endQuiet(page); ctx.didNotResolve = reason => ctx.note(reason); if (await codeFills()) return; continue; }`. That turn makes no model call.
    - `endQuiet` is needed because 3a's quiet window is still on at this point. Without it, text the fills re-render would be marked `data-tb-volatile` for good, and `screenKey` would ignore it.
    - The fresh `didNotResolve` keeps a failing refill off last turn's `FailureTracker` key. After the rebase on slice 2, this closure also sets `widen = true`.
- **Turns.** A turn is unchanged: code fills add no turn. A reuse turn is one loop pass with no model call.

## Must NOT build
- No change to `general.ts`, `guards.ts`, `purchaseGuard.ts`, `secrets.ts`, `checks.ts`, `identity.ts`, `testData.ts` or any `SKILL.md`.
- No second copy of any check: code fills call `actOn`, never a reduced version.
- No value, token or answer in the memory. No memory in `trialState()`, the event stream, the saved test, disk or Supabase.
- No code-made checkbox, radio, custom list, uncheck, click, submit, pick, upload, navigate or done.
- No view or effort work (slices 1 and 2).

## Tests (`tests/agentCache.test.ts`, local fixtures, scripted chooser that counts calls and reads `Progress`)
- **Three fields, one call (AC10).** A three-textbox form with Submit and general checks. The chooser plans on the first call. Then:
  - the next prompt's Progress shows all three filled;
  - exactly one call happened before that prompt;
  - three `fill` events were emitted in plan order;
  - three "Filled …" step lines exist;
  - the run passes;
  - the saved steps replay as today.
- **Held select (AC10).** A native select whose `change` handler submits the form to an order-completing address (copy the purchase-guard fixture pattern). After the plan, the code fill of the select is held. `state.question.kind === "purchase"`, no order request reached the server, and the question text matches what a model-proposed select gives in the same fixture (run both and compare).
- **Disabled after the plan (AC10).** Filling field 1 disables field 2 through its `input` handler. Field 2's code fill fails. Field 3 is not filled by code. The next prompt carries the "did not complete" (or "not interactable") feedback for field 2. Keep the test's own timeout above `actionTimeout`.
- **Checkbox and radio stay with the model (AC10).** A plan listing a textbox, a checkbox and a radio. Code fills only the textbox. Progress still lists the checkbox and radio as not filled.
- **Refill with no plan call (AC11).**
  - The fixture's server answers the first POST with HTTP 200 and the same form, empty, plus `<p>Your session expired. Please enter your details again.</p>`. The second POST shows "Application received".
  - The form POSTs to its own path (or the server redirects back to it). The screen key includes the pathname, so a different path would be a new screen and the test would fail for the wrong reason.
  - The chooser plans once and submits twice.
  - The second plan call never happens. The total call count is plan + submit + submit (+ done if the checks need it).
  - The fields are refilled by code. The run passes.
- **Changed kind under the same key (AC11).**
  - **Twin:** on the second render, "Email" is a `<select>` instead of a textbox; the key is the same, because field names are unchanged.
  - The textbox "Email" is not unique-visible any more, so the memory is dropped. No code fill happens on "Email". The model's next prompt is a normal one with the empty fields.
  - The run never ends Passed. Run it 3 times, 0 passes.
- **Never a value in memory (AC11).** After the refill test, `JSON.stringify(s.pdfRun!.form!.screens)` holds no typed value (the run's uid, email or phone token), and `trialState()` / `GET` state has no `screens` key.

Also run `tests/generalAgent.test.ts`, `tests/formFillTrial.test.ts`, `tests/formFillReview.test.ts`, `tests/interactiveAgent.test.ts`, `tests/reviewFixes.test.ts`, `tests/purchaseGuard*.test.ts`, `tests/agentReplay.test.ts`, `tests/customDropdown.test.ts`, `tests/agentWander*.test.ts`, `tests/agentView.test.ts` (after the rebase on slice 2), `tests/agentTurnCall.test.ts` and `npx tsc --noEmit`. When a chooser that answers by turn number breaks only because its fill prompt no longer comes, change the chooser to read Progress. Every assertion stays.
