# Slice 1: Result offer (checks from the real result page)

Builder: Developer (Sonnet). Review: Architect, then the Opus false-pass review (AC2, AC4, AC5, AC6, AC8) before merge.
Base: `prototype/recorder-browser-worker` after `fix/purchase-guard` merged. Merges first.

## Goal
A general run with no typed checks starts at once. When the agent says `done`, or `stop` after its own click or submit, code checks for errors first, then checks that the page moved on, then offers the person result candidates built from what is new. The person ticks; code re-checks every tick and only then passes and saves them. A bare "Yes" never passes.

## ACs covered
AC1, AC2, AC3, AC4, AC5, AC6, AC7, AC8. AC18 twins: Hindi error after Confirm, unserved PIN, `#done` by `navigate`, result heading present on the first screen. AC19 for the files below.

## Commit order (required)
1. **Types only** (slice 2 branches from this commit): `src/stages/liveStoreTrial.ts` `trialState()` gains `goalSteps: undefined as { name: string; done: boolean }[] | undefined`, `question` gains optional `candidates?`, `evidence?` and the answers item gains `ticked?` (architecture.md 3.3); `web/src/pages/record/recorderApi.ts` trial type gains the same, plus `"purchase"` if not already in the union. `tsc --noEmit` and `npm run web:typecheck` green.
2. The rest.

## Files it may touch
- `src/agent/checks.ts`
- `src/agent/skills/general.ts`
- `src/stages/salesforcePdfTrial.ts`
- `src/stages/liveStoreTrial.ts` (only `trialState()`)
- `src/server/recorderSessions.ts` (only `answerTrial`; nothing in the Record-tab capture paths onClick/beginTyping/captureTyped)
- `src/server/index.ts` (only the `/api/recordings/:id/answer` route)
- `web/src/pages/record/recorderApi.ts`
- `web/src/pages/agentic/AgenticPage.tsx`
- `web/src/pages/agentic/components/AgentStartForm.tsx`, `ChecksCard.tsx`, `AgentRunView.tsx`
- `tests/generalAgent.test.ts`

## Interfaces it must honor
architecture.md 3.1 to 3.4 exactly: `Shot`, `ResultCandidate`, `CheckOffer`, `errorTexts`, `movedOn`, `resultCandidates`, `heldIn`; `PdfRun.confirm` and `PdfRun.track` shapes; trial-state optional fields; `answerTrial(s, answer, remember, choose?, ticked?)`; the answer route's optional `ticked`.

## Behaviour, in code order

**Start (AC1).** `salesforcePdfTrial.ts`: `pdfTask` gains `proposeChecks: z.boolean().optional()`. `runPdfTrial` calls `proposeChecks` only when `!run.checks && run.task.proposeChecks`. Otherwise it goes straight to the loop with `run.checks` unset (`checks()` returns `[]`) and `state.approvedChecks = [...(run.checks ?? [])]`. Typed checks keep today's path (already-true refusal, freeze).

**Shots.** `snap()` in `general.ts` also returns `aria` (`page.locator("body").ariaSnapshot()`, uncut) and `errs` (`errorTexts(page)`). The first `track()` stores `first: Shot`. When `track(advance)` sees an acted turn, `t.act` copies `body, url, signals, aria, errs` from the previous snapshot and `clicked` = the control name from the loop's own last action line (`Clicked X`, `Submitted the form using X.`, `Searched using X`). `navigate` still clears `t.act` and sets `t.navigated` (AC8).

**`errorTexts`.** Counts `role=alert`, messages tied to `aria-invalid=true` fields, `:invalid` fields only when their value is non-empty (an empty required field, or a form cleared after a good submit, is not an error), and text inside elements whose class or id contains err, error, invalid or warn.

**`siteError()` (AC6, AC8: errors first).** In this order: submit status >= 400; any `errorTexts(page)` entry not in `t.act?.errs ?? t.first.errs`; a new signal text with `errorWords`; a new body line (`fresh()`) with `errorWords`. Returns the text as evidence. The existing `afterSnapshot` quick loop picks this up unchanged, so a Hindi `<p class=err>` after a real form submit also fails at once.

**`finishDone(ctx)` decision table** (replaces the current body; keep `pass`/`fail` helpers):
1. `results = track(ctx, await waitForChecks(...), false)` (`[]` when no checks).
2. Sign-in wall: `(!checks().length || !results.every(met)) && await ctx.signedOut()` -> `ctx.needSignIn()`.
3. `siteError()` -> Failed with that text. No question (AC6).
4. Typed checks, all met: proven -> pass; else fail "nothing was proven" (unchanged).
5. `t.navigated` -> Inconclusive (unchanged message).
6. No checks and no `t.act` (no own click or submit since the start or the last navigate) -> Inconclusive "The agent did not click or submit anything that could show a result." Never Passed (AC2). With typed checks and no `t.act`, fall through to today's "Not met" failure (AC1: typed checks unchanged).
7. `movedOn(t.act, now, t.act.clicked)` false:
   - new body lines exist -> `throw new StuckError('The page shows "<first new line>" and "<clicked>" is still there, so the goal is not finished.')` (AC5; the loop turns it into the stuck card and keeps `stuckReason`);
   - typed checks -> Failed "Not met: ..." (unchanged);
   - no checks -> Inconclusive "The page did not change after the agent's last action."
8. Moved on, a typed check `contradicted` (present but wrong, or names a run token) -> Failed "Not met" (unchanged).
9. `offer = resultCandidates(t.act, now, t.first, tokens.uid)`. No `url` or `heading` candidate -> typed checks: Failed "Not met"; none: Inconclusive "The page moved on, but showed no new heading or address that code can check."
10. Otherwise ask: `run.confirm = { question, candidates, evidence }`; `state.question = { kind: "confirm", text: question, options: ["None of these"], candidates: [{id, kind, label}], evidence }`; status `needs_input`. Question text: "The site now shows the items below. Tick the ones that prove the goal worked." The full `check` objects never leave the server.

**`stopMeansDone` (AC7).** `() => !!run.track?.act`. The decision table above then decides; a stop on a page that did not move on can no longer reach a question.

**`resolveConfirm(ctx)` (AC4).** Reads the last answer for `run.confirm.question` and its `ticked`. Empty -> Failed "You said this was not the expected result. Not met: ..." (keep today's wording). Otherwise, for each ticked candidate, all three must hold: `evaluateCheck(page, check, tokens).met` now; `!heldIn(check, t.act, tokens)`; `!heldIn(check, t.first, tokens)`; and at least one ticked is `url` or `heading`. Any failure -> Inconclusive naming the check that did not hold (the page changed after the offer; never Passed). All good -> `state.approvedChecks = [...approved, ...ticked checks]`, `state.confirmedText` = the ticked labels joined by "; ", then `pass(ctx, results, tickedChecks, 'You confirmed this result: ...' + unmet note, [...results, ...tickedResults])`. Saved assertions come from `checkEvents` (so `{{uid}}` is kept, AC8).

**`answerTrial` (route rules, architecture.md 3.4).** For a `confirm` question with `candidates`: validate `ticked` and store it on the answers entry. The route reads `ticked` only when it is an array of up to 4 strings matching `/^c\d$/`, else 400.

**Prompt.** `general.ts` `prompt()`: with no checks, the line reads "No success checks were given. When the goal is finished, choose done; code shows the person what changed." With checks, unchanged.

**UI (sentence case, no em dashes, labels, keyboard, loading/empty/error states).**
- `AgentStartForm`: a native `<details>` "I know what success looks like" holding the existing `Row` editor (exported from `ChecksCard`) and the "Kind of check" + "Add check" control. Collapsed by default. Checks typed here go in `pdfTask.checks` via `AgenticPage`; an empty list sends nothing. Start stays disabled while any typed row is incomplete, with the reason in the existing `#rxAgentWhy` line (the start route's 400 text for a bad `pdfTask` is about records and is not this slice's to change). The goal hint changes to "Any goal on the site. When the agent finishes, you tick what proves it worked." Server 400 text shows in the existing error note.
- `ChecksCard`: the "no checks" state reads "No checks typed. When the agent finishes, you tick what proves the goal worked." The proposal-approval mode stays for `proposeChecks` runs.
- `QuestionCard` confirm mode with `candidates`: a `<fieldset>` with legend "What proves the goal worked?", one labelled checkbox per candidate, `evidence` as a hint list ("Also shown: ..."), a "Confirm" button disabled until a heading or address is ticked (hint says why), and a "None of these" button. Sends `answerTrial(id, "Confirm", false, ticked)` or `answerTrial(id, "None of these", false, [])`. Busy state disables both.
- Steps panel: when `trial.goalSteps` is set, show it above the timeline as an ordered list, each item with "Done" or "To do" text (not color only).

## Must NOT build
- No change to `loop.ts`, `guards.ts`, `actions.ts`, `fillForm.ts`, `identity.ts`, `SKILL.md`, `public/app.js`, `purchaseGuard.ts`, the generator or replay.
- No pattern check type; no saving of order numbers; no model call in the offer, the tick check or `resolveConfirm`.
- No new route; no renamed or removed field; no new CSS file.
- Do not delete `proposeChecks` or `approveChecks`.

## Tests (`tests/generalAgent.test.ts`, local fixtures, scripted chooser)
Pure unit tests: `movedOn` (url change, hash change, clicked line count drops, new dialog with heading; NOT: same page with a new paragraph), `resultCandidates` (hash `#done`, path segment, digit refusal, uid -> `{{uid}}`, a heading already in `first` not offered, order id to evidence), `heldIn`.

New fixture `SPA` (hash routes `#home`, `#cart`, `#checkout`, `#done`; Confirm is a plain `<button type=button>` outside any form; `#done` shows `<h1>Order received!</h1>` and "Order SM-1042"):
- **Good path:** no typed checks, scripted clicks through to Confirm, then `done`. Expect question kind `confirm` with candidates `Address contains "#done"` and `Heading "Order received!"`, evidence mentions SM-1042, and no candidate holds a digit. Tick both: Passed; saved steps have `assert_url` "#done" and the heading assertion, no "SM-1042"; the replay with no model passes.
- **`stop` after the click** instead of `done`: same offer (AC7).
- **Bare Yes:** `answerTrial(s, "Yes")` with no ticks -> Failed. `ticked: ["c9"]` -> 400. Only a text candidate ticked -> 400.

Broken twins, each run 3 times in a loop, 0 passes, `question` never kind `confirm`:
- **Hindi error:** Confirm adds `<p class=err>6 अंक का पिनकोड डालें।</p>`, button stays -> Failed, evidence holds that text.
- **Unserved PIN:** same with "इस पिनकोड पर अभी डिलीवरी नहीं होती।" -> Failed.
- **Plain paragraph, button stays:** Confirm adds `<div>₹136 more to order</div>` -> kind `stuck`, `stuckReason` contains that text.
- **`#done` by navigate:** model navigates to `#done` after a click -> Inconclusive, no question.
- **Heading on the first screen:** the first screen already shows "Order received!", and Confirm renders the result view on the SAME address (no hash change) while the Confirm button disappears. No url candidate and the heading is not new, so no heading or address candidate exists -> never Passed, never kind `confirm` (Inconclusive). Also a pure `resultCandidates` test: a heading present in `first` is never offered.
- **Empty checks, no click:** model says `done` at once -> Inconclusive (AC2).

Permitted existing-test changes (architecture.md section 8): `:534` expects the stuck card; `:285` ticks the heading and keeps the replay assertion; `:254` and `:515` add `proposeChecks: true`. No other existing assertion may be loosened.

Run: `npx vitest run tests/generalAgent.test.ts tests/agentReplay.test.ts tests/agentWall.test.ts tests/reviewFixes.test.ts tests/customDropdown.test.ts`, `npx tsc --noEmit`, `npm run web:typecheck`, `npm run web:build`. Any verdict change in the other four files caused by the new `stopMeansDone` must be reported, not patched in the test.
