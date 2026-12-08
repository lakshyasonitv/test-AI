# Slice 6: fill every planned field in one action, `fill_all` (I5 part 2)

- Batch 2. After slice 5 is committed. Runs alone.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` section 2.10 and risk R5. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC19.
- One commit. No Co-Authored-By or Claude lines.
- The offline bench is stale (exit 3). Expected. No re-record, no live run.

- **Expected red until T4, and only this:** `tests/bench.test.ts` "the offline runner, end to end on recorded answers" (line ~161) replays the real committed cassettes, so it fails once the fingerprint changes. Do not edit or skip it; T4's re-record turns it green. Every other test must pass. The slice report lists every failing test by name; any failing test other than that one case blocks the slice.
- **Smoke test while replay is red:** run `npm run bench -- --null` (no cassette, no key) and diff its per-task outcomes against the slice 3 gate's null results file (its path is in the slice 3 report):
  `node -e 'const f=(p)=>JSON.parse(require("fs").readFileSync(p,"utf8")).tasks.filter(t=>t.ran).map(t=>t.id+" "+t.repeats.map(r=>r.outcome).join(",")).join("\n"); console.log(f(process.argv[1])===f(process.argv[2])?"same":"DIFFERENT\n"+f(process.argv[1])+"\n--\n"+f(process.argv[2]))' <slice-3-null-file> <this-null-file>`
  Any change in a task's outcome is explained in the slice report. `pairs` must stay 0/18 with 0 false passes.

## Goal

After a plan, one action makes code fill every planned, not-yet-filled field visible on the current screen, in plan order, with the same code-made values as single `fill`/`select`/`check`. It stops early and says what is left when a fill fails or the screen reveals new fields. It never clicks a button. Fewer turns per form.

## Acceptance criteria owned

AC19. (AC20, the action-list audit, is a test-phase step, T3; this slice does not remove any kind.)

## Files you may touch

- `src/agent/actions.ts` (fingerprinted): schema `z.object({ action: z.literal("fill_all") })`; `actionHelp.fill_all`; `actionExample.fill_all`. Do NOT add it to `targetKinds` (the loop hands it to `handler.act` with no target, loop.ts:454-457).
- `src/agent/skills/fillForm.ts` (fingerprinted): in `fillFormHandler.act`, before the single-control code. **Extract** the existing single-field body (fillForm.ts ~462-519: planned lookup, radio-group rule, fill/select/check, emit, `f.filled`, action line) into one inner function used by both the single actions and `fill_all`. No copy of that logic.
- `skills/general/SKILL.md`, `skills/fill-form/SKILL.md` (fingerprinted): add `fill_all` to `tools`; one rule each in Act, generic, with a valid label, for example: "After a plan, use fill_all to have code fill every planned field on the screen in one step; then submit or click the next step yourself. Use fill, select or check for one field." Adjust the Locate rule that says "Choose fill, select, check or uncheck for the next field" so it also offers fill_all.
- `src/agent/skills/general.ts` (fingerprinted) only if needed for `fill_all` to pass through to `base.act` cleanly. It should not be: today a kind with no `role` reaches `base.act` with `planned` undefined. Prove it with the test; do not edit if not needed.
- New test `tests/agentFillAll.test.ts`.

## Behaviour

Before the first field, note the visible-field count (`input, select, textarea` that are visible, not hidden or file) and `page.url()`.

For each planned field `p` in `f.plan` order:
1. Skip when `done(p)` (filled, skipped, or its radio group already answered).
2. Resolve `page.getByRole(p.role, { name: p.name, exact: true })`. Skip it and list it as left wherever a single `fill` would refuse it (the loop's checks at loop.ts:463-486, which `fill_all` bypasses):
   - not `isUniqueVisible` -> left, "not unique on this screen";
   - an open dialog (`modalScope(page)`) that does not contain it -> left, "behind an open dialog";
   - not `isInteractable(target, page)` -> left, "not interactable".
3. Choose the single action by the planned kind. **`fill_all` never chooses a tick:**
   - typeable -> fill (code-made value, as today);
   - native `select` -> select (code-chosen option via `chooseOption`, as today);
   - checkbox or radio -> check **only when the goal names it**, using the same whole-word goal test the radio rule uses (fillForm.ts:475, `inGoal`). Every other checkbox or radio is left, "choose with check". Ticks have no code-made value; choosing them stays the model's job (AC19 "code-made values as today");
   - anything else (a custom list the general skill opens with `pickCustom`) -> left, "use select".
4. Hold, act, release, exactly like a single fill (loop.ts:529-535), using the pattern at explore.ts:485-491: `const held = await holdSubmit(page.url(), target, p.name, state.testSiteHost)`, then act inside `try`, and `attempted = await held?.release()` in `finally`, so the hold is released even on a throw and **before** the next field's hold. A purchase hit -> `ctx.purchase(hit)`, return `"return"` (no later field is touched).
5. Call the shared inner function. If it returns `"return"` (a value question or a pause), return `"return"`. If the field did not end up in `f.filled`, or an action error is thrown (`isActionFailure`), stop.
6. After each field: stop when the visible-field count **differs** from the count noted at the start (either direction), or when `page.url()` changed: "The screen changed; plan the fields it shows now."
7. Never click, submit or press Enter.

End: `ctx.feedback = "Filled <names>." + (left ? " Left: <name (why)>, ..." : "") + " " + next()`. When the plan is empty: `ctx.note("There is no plan yet. Send a plan of the fields on this screen first.")`. When nothing was left to fill at the start: `ctx.note("Every planned field on this screen is filled. " + next())`. Return `"continue"`.

## Tests (tests/agentFillAll.test.ts)

1. AC19 fixture test on the `intake` page: serve or `setContent` the HTML from `pages.intake` (read-only import of `src/bench/pages.ts`). Stub chooser: a plan of the page's visible fields, then `{"action":"fill_all"}`, then `{"action":"stop"}`. Assert every planned field has a value, the fields were filled in plan order (emit order), exactly one `fill_all` turn did it, `f.submits === 0`, and no POST reached the page.
2. A field whose fill reveals a new required field (own `setContent` page): stops after that field and lists the rest as left.
3. A planned field that is not visible on this screen is skipped and named as left; the visible ones are filled. A field behind an open dialog, and a disabled field, are skipped and named as left.
3a. Ticks: a planned optional checkbox the goal does not name stays unticked and is named as left ("choose with check"); a radio group the goal does not name is left untouched; a checkbox the goal names is ticked.
3b. A field whose fill removes a field, or changes the URL (hash route), stops the action there.
4. A field with an `onchange` that submits a form posting to an order-like URL: `holdSubmit` holds it and the run asks (purchase), same as a single `fill` (copy the setup of the existing holdSubmit test if there is one; `grep -rl holdSubmit tests`). Also assert that no planned field after the held one was filled and that no POST arrived.
5. `fill_all` with nothing left -> the "Every planned field" note, no emit. With no plan at all -> the "no plan yet" note.
6. Single `fill`, `select`, `check` behave as before (run the existing form tests below).

Also run, one at a time: `tests/agentExamples.test.ts`, `tests/agentErrorText.test.ts`, `tests/agentClickUntil.test.ts`, `tests/agentSkills.test.ts`, `tests/formFillTrial.test.ts`, `tests/formFillReview.test.ts`, `tests/fillPrefilled.test.ts`, `tests/generalAgent.test.ts`, `tests/agentReplay.test.ts`, `tests/livePdfTrial.test.ts`, `tests/agentValues.test.ts`. Explore's plan-fill path calls `base.act` (explore.ts:488), so the single-field extraction reaches it: also run, one at a time, `tests/exploreCases.test.ts`, `tests/exploreRevealed.test.ts`, `tests/exploreRewrite.test.ts`, `tests/agentWander.test.ts`, `tests/agentWanderG1.test.ts`. `npm run typecheck`.

## Must NOT

- Click any button, submit or continue control, or press Enter.
- Make values any other way than the existing code path (`planned.token`, `pageFieldValue`, `chooseOption`), or tick a checkbox or radio the goal does not name.
- Duplicate the single-field fill code.
- Add `fill_all` to the explore or upload-file skills.
- Remove any action kind.
- Touch `src/bench/**` (except read-only imports in tests), fixtures, twins, checks or cassettes. Re-record or run live.
