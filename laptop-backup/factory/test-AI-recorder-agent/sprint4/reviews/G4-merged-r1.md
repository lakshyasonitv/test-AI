# G4 Sprint 4, merged (sprint4/merge @ c4d8e15), round 1

Reviewer: Architect. Diff `ef478e4..c4d8e15`, read only. Line numbers are from the merged worktree.

## Zero-diff check (AC14)
`guards.ts`, `general.ts`, `purchaseGuard.ts`, `secrets.ts`, `checks.ts`, `backoff.ts` and `skills/*/SKILL.md` are not in the diff. Pass.

## The four cross-slice questions

**Q1. Stale didNotResolve on the reuse path.** No stale closure. `loop.ts:473` reassigns `ctx.didNotResolve = reason => ctx.note(reason)` before `codeFills()`, so last turn's `next`/`screen.key` never reaches `FailureTracker`. No other caller can run before that line in a turn (grep: every other call sits inside `actOn` or `handler.act`). Missing piece: architecture 3.7 says "After the rebase on slice 2, this closure also sets slice 2's `widen = true`", and the code does not set it (item 1).
On the plan path (`loop.ts:611`), a failed code fill runs this turn's closure (`loop.ts:585`). That records the *plan* action in `FailureTracker`, sets `widen` and adds the note. The attribution to the plan is acceptable: if the model re-sends the same plan and the same fill fails again, the run stops as stuck. That matches what two failed model fills of that field would do today. No change asked.

**Q2. Change block after code fills.**
- *Plan path:* this is correct. `prev`/`actionsAtPrompt` are taken at `loop.ts:502-503`, before the fills. On the next turn `state.actions` has grown by the "Filled X." lines, so `loop.ts:465` diffs the pre-fill page against the filled page. The filled values show up as Added/Gone control lines. `lastTarget` is the last code-filled field (`loop.ts:359`), so the form view at `loop.ts:459` is built on the right form.
- *Reuse path:* no prompt is built, so `prev` keeps the page from the last *prompted* turn. That page was usually the already-filled form, just before the submit. After the refill, the next change block compares filled with filled. If the page came back empty with no new message, the model reads "Nothing on the screen changed after your last action." In the AC11 case (a "session expired" message) the message line is Added, and it is listed first, so the block is fine. Item 3.

**Q3. planTurn vs reuse.** They agree. Memory is written under `ctx.screen = here.key` (`fillForm.ts:534`), and `here.key` is only ever (a) a prompted turn's key, which was added to `seenKeys` at `loop.ts:509-510`, or (b) a reuse turn's key, which is already in memory and therefore already seen. `SCREEN_KEY` (guards.ts:218-231) uses field labels, not values, so a refill does not change the key. The turn after a reuse is routine ("minimal"), which is right. `replanNext` and `widen` survive a reuse turn (they are reset only after a prompt), so a re-plan still gets its "medium" whole-page turn after the refill.

**Q4. Duplication.** No helper is written twice in a way that matters. `view.ts` reuses `INTERACTIVE_ROLES`, `bodyLines` and `redactSecrets`. `fillForm.ts` reuses `isUniqueVisible`, `isInteractable`, `describeField`, `keyOf` and `typeable`. `actOn` moved the target block and did not copy it. Small repeats, all cleanups, listed as items 4-5.

## REVISE

1. **`loop.ts:473`: also set `widen = true` in the reuse-path closure** (`ctx.didNotResolve = reason => { ctx.note(reason); widen = true; }`). *Real bug, small; it breaks the spec.* AC5 and architecture 3.7 say the turn after any unresolved proposal shows the whole page. Scenario: a form comes back empty, `reuse` passes, and the first refill fails `isInteractable` because a cookie bar now covers the field. The next prompt is the narrowed form view, built on `lastTarget`, which is the last field filled before. The cookie bar's button lies outside the form, so the model never sees it. Add a test to `tests/agentCache.test.ts`: a refill that fails on the reuse path makes the next prompt the whole page.

2. **`fillForm.ts:372-391` with `loop.ts:471-476`: stop `reuse` from refilling the same screen turn after turn with no model call in between.** *Real bug.* Scenario: a `type=tel` box whose page script clears any value that fails its mask on blur. The plan turn code-fills the phone and then the next field, and the blur clears the phone. Every later turn, `reuse` finds "filled but empty", the re-check passes, and code refills it. The `continue` uses up a turn each time, so the run spends all of `maxTurns` without one model call and ends on `limitMessage`. Before this sprint, the model at least saw the empty box. Fix (smallest): in the loop, skip `reuse` when no model turn has happened since the last reuse. Record `state.modelTurns.length` when reuse fires and compare it on the next turn. Then the model sees the field that will not stay filled. AC11 says "when the run *returns* to a screen key", so this narrows the trigger to what the PRD asks for. Add a test: a field that clears itself after the fill reaches a model turn instead of the turn limit.

3. **`loop.ts:471-476`: on the reuse path, set `prev = { key: here.key, text: hiddenWhole }` before `codeFills()`.** *Real but minor: the model sees a misleading message.* Scenario: the model submits a filled form. The site re-renders it empty with no message, at the same key, and code refills it. The next prompt says "Nothing on the screen changed after your last action.", so the model believes its submit did nothing. With this line, the block compares the emptied page with the refilled one and reports the refilled fields, which is what actually happened. Leave `actionsAtPrompt` alone: the "Filled" lines already make it grow. Extend the AC11 test to assert that the next prompt's change block names a refilled field.

4. **`loop.ts:455` and `loop.ts:462`: build `tree`'s dialog part with the `cut` helper from `loop.ts:458`, and keep the marker "A dialog is open; close it to reach the page" in one const.** It is also used in `actOn` at `loop.ts:341`. *Cleanup.* Today one string literal appears three times, and the slice-and-note logic is written twice in adjacent lines. Behaviour stays the same.

5. **`loop.ts:408`: indent `return "next";` to the function body.** *Cleanup, cosmetic only.*
   Not asked: `view.ts:66` repeats the page-side `shown` from `guards.ts:219`. Both are string bodies that run in the page (TD-40), and `guards.ts` must stay unchanged (AC14), so the copy stays.

Items 1-3 are for the Developer (Sonnet) on `sprint4/merge`, then the full suite and the intake smoke test again. Items 4-5 can go in the same commit or be dropped.

REVISE
