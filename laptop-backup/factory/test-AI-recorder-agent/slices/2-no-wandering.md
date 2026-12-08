# Slice 2: No wandering, and goal steps

Builder: Developer (Sonnet). Review: Architect.
Base: branch from slice 1's first commit (types only). Merges after slice 1.

## Goal
The guards stop repeating the same useless click even when a carousel, timer or live region keeps changing the page. The model sees an open modal dialog first and cannot click behind it. A stuck run says what code knows. The model may name goal steps once; code ticks them.

## ACs covered
AC9, AC10, AC11, AC12, AC13, AC16. AC18 twins: below the minimum with Continue disabled; a dead "+" button. AC19 for the files below.

## Files it may touch
- `src/agent/guards.ts`
- `src/agent/loop.ts` (NOT the `ctx.identity = ...` line, merged base line 389: slice 3 owns it)
- `src/agent/actions.ts`
- `skills/general/SKILL.md`
- `tests/agentWander.test.ts` (new)

## Interfaces it must honor
architecture.md 3.5 and 3.6. Writes `state.goalSteps` (declared by slice 1) and never any other trial-state field shape. Page-side code is a string or `new Function` body with no named inner functions (TD-40).

## Behaviour

**Screen key (AC9).** `startQuiet(page)` right after `settlePage` returns; `endQuiet(page)` right before acting on the model's reply. While quiet, a page-side MutationObserver (installed once per document, idempotent) sets `data-tb-volatile` on the nearest element whose text changed. `screenKey(page)` is read after the model replies (so the model's think time is the quiet window) and is built from: origin + pathname + hash with digits as "#"; the open modal's heading; the visible form field names; h1/h2 text outside `[aria-live]`, `[role=marquee]`, `[role=timer]`, `[role=status]`, `[aria-roledescription=carousel]` and `[data-tb-volatile]`. It replaces the `fingerprint` at merged loop.ts line 276 (keep `parts.progress` in the key) and the `snapshot` argument of `FailureTracker.failed`.

**Click effect (AC10).** Before a `click`: `ClickRepeats.before(targetKey(role, name))` (throws `StuckError` with "Clicking <name> changed nothing twice, so the run stopped." on a third try after two ineffective clicks), then `clickEffect(page, target)` returns a digest of: URL, number of open dialogs, the text of the target's nearest `article`, `li`, `[role=row]` or `dialog`, the text of `[aria-live]` regions, and the digits in link and button names inside `header`/`nav`. On the next turn, after the settle, `effectNow` re-reads the same digest (detached container = changed). `ClickRepeats.after(key, effective)` returns feedback at the second ineffective click: 'Clicking "<name>" changed nothing. <blockers> Choose a different control or ask.' An effective repeat of one key is allowed 15 times; the 16th stops with a reason. `targetKey` replaces currency amounts (₹, $, €, £, Rs) and digits with "#".

**Toward the goal (AC11).** After each acted turn, `NoProgress.acted(key, label)`: a key not seen before in the run resets the count; six acted turns in a row with no new key return `"replan"` once. The loop then sets feedback: "You have visited: <labels>. The next goal step is "<first undone goalSteps name>" (if any). Choose an action that reaches a new screen." If six more acted turns reach no new key, throw `StuckError`.

**Dialog first (AC12).** `modalScope(page)` finds an open modal `dialog` (`:modal`) or a visible `[aria-modal=true]`. When there is one, the model's snapshot is that element's `ariaSnapshot()` with the first line "A dialog is open; close it to reach the page". Before acting on any target, if a modal is open and the target is outside it, refuse at once with `ctx.didNotResolve("A dialog is open; close it to reach the page.")`, no click and no 6 s timeout. When the body snapshot is longer than 16,000 characters, append "(page continues; scroll to see more)" after the cut.

**Stuck text (AC13).** In the loop `catch (StuckError)`: question text = "I'm stuck. " + `err.message` + " " + `blockers(page)` joined + (screen errors, if any, as "The page shows: ...") + " Last actions: <last 3 of state.actions>." + (next undone goal step, if any) + " What should I do?". "no error messages" is removed. `blockers(page, near)`: `near` is the last acted target's nearest `section`, `form` or `main` (the page `main` when unknown); up to 2 visible disabled buttons inside it (`:disabled` or `aria-disabled=true`), each as 'The button "<name>" is disabled. The page says "<nearby text>".' where nearby text is the first other text line (max 160 chars) inside the button's nearest ancestor that has text besides the button. The same blockers go into the ineffective-click feedback and the re-plan feedback.

**Goal steps (AC16).** `actions.ts`: `plan.steps` optional, `plan.fields` default `[]`. In the loop, before the handler sees a `plan`: if `steps` is present and `state.goalSteps` is unset, set it (`done: false` each). A plan with no fields then gets `ctx.note("The goal steps are saved. Continue with the first step.")` and `continue` without calling the handler. A plan with neither fields nor steps is an invalid reply (`invalid.bad("A plan needs fields or steps.")`). `needPlan` is cleared only by a plan with at least one field, so the fill-form "opens with a plan" rule is unchanged. Steps sent again later are ignored. Ticks: when an own click, submit or search (the turns that push "Clicked/Submitted/Searched") is followed by a screen key never seen before, the first undone step is marked done. Nothing else ticks; no verdict reads a tick.

**SKILL.md.** One line each: steps may be named once in the first plan ("steps": short names); a dialog shown first must be closed or used before the page; done is for when the result is on screen.

## Must NOT build
- No verdict change: these guards only give feedback, stop to ask, or tick. They never pass or fail a run.
- No change to `general.ts`, `checks.ts`, `fillForm.ts`, `identity.ts`, `recorderSessions.ts`, `liveStoreTrial.ts`, any web file, the generator or replay.
- No token reduction work (Sprint 4): no interactive-only snapshot, no answer-format change.
- No `purchaseNamed` final-step rule.

## Tests (`tests/agentWander.test.ts`, local fixtures, scripted chooser that waits 600 ms per turn to stand in for model time)
- **Wandering:** heading rotating every 500 ms via `setInterval`; a product card whose picture button opens `showModal()` dialog with "Add to cart" and "Close". Chooser clicks the card three times. Expect: the second click is refused with "A dialog is open", the model's prompt starts the tree with that line, and the run reaches kind `stuck` within 3 turns of the first refusal.
- **Twin without the carousel:** same result (the carousel no longer matters).
- **Stepper:** "+" raises a counter shown in the card; 11 clicks, no stop.
- **Dead "+" (AC18 twin, 3 runs, 0 passes):** "+" changes nothing. Feedback after the 2nd click names it; the 3rd proposal stops with a reason naming it; never Passed.
- **Disabled Continue (AC18 twin, 3 runs, 0 passes):** a cart page with `<div>₹136 more, minimum ₹150 order</div>` and a `disabled` "Continue" button. The chooser keeps clicking "Add more" and back. The stuck question names the disabled "Continue" button and the nudge text, and never contains "no error messages".
- **Re-plan:** six acted turns between two known screens produce one feedback naming the visited screens and the next goal step; six more give the stuck card.
- **Steps:** a four-screen hash SPA; plan with `steps` and no fields; four own clicks to new screens give four ticks in order. Twin: the chooser sends `steps` again claiming progress while clicking a no-op on the cart: no tick.
- **Empty plan:** a fill-form run that sends `{"action":"plan","fields":[]}` first gets invalid-reply feedback and still has to plan fields.
- **Cut notice:** a page over 16,000 characters of snapshot gets "(page continues; scroll to see more)".

Also run `tests/agentGuards.test.ts`, `tests/generalAgent.test.ts`, `tests/agentWall.test.ts`, `tests/reviewFixes.test.ts`, `tests/customDropdown.test.ts`, `tests/agentReplay.test.ts`, `tests/purchaseGuard*.test.ts`, `npx tsc --noEmit`. A guard that now stops a flow those tests expect to finish is a bug in this slice, not in the test.
