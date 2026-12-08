# G4 Sprint 3a, all slices, round 1

Reviewer: Architect. Date: 2026-12-03.
Trial: throwaway worktree `tb-s3a-g4`, branch `g4/trial` from 63f0fda, merged d709097 (slice 1), then 95f1e1d (slice 2), then caf444f (slice 3). I also ran a separate trial rebase of slice 3 onto 95f1e1d (branch `g4/rebase`). Both are deleted.
Base drift: `prototype/recorder-browser-worker` is at 22e24e9. 63f0fda..22e24e9 is one commit that changes only `project-brain/` files, so this trial matches the real merge.

## 1. Merge result

| Step | Result |
|---|---|
| merge slice 1 (d709097) | clean |
| merge slice 2 (95f1e1d) | clean. The two slices share only dac20ec, which is the same commit in both, and their files do not overlap. |
| merge slice 3 (caf444f) | 1 conflict, `src/agent/loop.ts`, at the identity line (merged line ~453) |
| rebase slice 3 onto 95f1e1d | 1 stop, at the first commit d240515. That is the only slice-3 commit that touches loop.ts. The other 7 commits replay cleanly. The loop.ts result is the same as the merge result. |

**The single conflict.** Slice 2 added two lines right after the identity line, and slice 3 rewrote the identity line. To resolve it, keep slice 3's line and both of slice 2's lines:

```ts
        // A replay sees every exact role+name match, visible or not: more than one means it needs an address of its own.
        ctx.identity = await controlIdentity(page, target, control.role, control.name, total);
        lastTarget = target;
        lastBlockers = await blockers(page, target);
```

The import conflict resolves on its own: slice 2 edits the guards import line and slice 3 edits the identity import line, so git keeps both. After the resolution, `stableIdentity` is no longer imported in loop.ts. `controlIdentity` still calls it inside identity.ts.

## 2. Typecheck and tests on the merged tree (1+2+3)

- `npx tsc --noEmit -p .`: clean. `npx tsc --noEmit -p web/tsconfig.json`: clean.

| Group | Files | Tests | Ledger reference |
|---|---|---|---|
| generalAgent | 1 | 44/44 | 44 |
| errorTextsStructural | 1 | 10/10 | 10 |
| agentWander + agentWanderG1 | 2 | **24/25, 1 FAIL** | 25 |
| agentGuards | 1 | 25/25 | 25 |
| formFillTrial + interactiveAgent + livePdfTrial | 3 | 33/33 | 33 |
| agentValues* | 4 | 29/29 | 26 at G1 r3, plus tests added in dev r3 |
| purchaseGuard* | 2 | 67/67 | - |
| agentReplay | 1 | 3/3 | - |

**The failure:** `tests/agentWander.test.ts:140`, "a stepper raised 14 times on one screen is not stopped". I reproduced it on the 1+2 merge alone (before slice 3), so slice 3 is not the cause. Here is what happens:

- After 14 effective "+" clicks, the scripted model replies `stop`.
- Slice 1 changed `stopMeansDone` to `() => !!run.track?.act` (general.ts:241, AC7). The stop therefore becomes `done`, and `finishDone` runs.
- The page did not move on: same URL, and "+" is still there. A fresh line "14 items +" did appear. So `finishDone` throws `StuckError('The page shows "14 items +" and "+" is still there, so the goal is not finished.')`. That is AC5's "new text next to a clicked button that is still visible gives the stuck card".
- Slice 2's catch turns that error into the stuck question, and line 143 `expect(s.trial!.question).toBeUndefined()` fails.

No wandering guard fired: `ClickRepeats` and `NoProgress` stayed silent, and there is no re-plan text. The product behaviour is what AC5/AC7 require. The test was written before slice 1's stop semantics existed. This is a test expectation to update, not a code bug, and the update is not a weakening: the new assertion pins the exact cause instead of "no question at all".

## 3. Cross-slice review

### Pieces working together
- **The result offer and the no-progress logic do not fight.**
  - `run.confirm` is resolved in `afterSnapshot` (loop.ts:298, general.ts:246). That happens before the loop reads a screen key, calls `NoProgress.turn`/`acted` or calls `ClickRepeats.before`, and it returns before any model turn. So a run that waits on the offer, or that has just been answered, cannot be stopped as wandering.
  - A result that appears on a new screen comes back from `acted` as "new", which resets the counter and ticks a goal step.
  - A result that appears inline on the same screen after a click that worked is not counted (E1).
  - Slice 1's not-moved-on `StuckError` reaches slice 2's stuck card. It goes through the "no field errors" branch: `"I'm stuck." + err.message`, the blockers, the last actions and the goal step, redacted and capped. The failing test above shows exactly that text.
- **Values (slice 3) reach fills that slice 2 allows.**
  - fill and select go through the `targetKinds` branch. The dialog refusal (loop.ts:435-438) runs before `controlIdentity` and `handler.act`, so slice 3's `pageFieldValue` only fills targets that passed that refusal.
  - A steps-only plan (slice 2) never reaches the fill handler. `needPlan` is cleared only by a plan with fields, so slice 3's plan-time values are always computed from a real field list.
  - The ask that slice 3 adds for a missing digit-format value uses the same `needs_input` path as `askWhichOption`.

### Duplication found
- **Text helpers:** none. `clip`/`bodyLines` now live once, in checks.ts:242-243, and general.ts imports them. Slice 2's loop caps use inline `.slice(n)` on already-redacted strings and do not re-implement clip.
- **Error readers (non-blocking, Sprint 4):**
  - `screenSignals` (guards.ts:105, pre-existing) reads role=alert and the targets of aria-invalid describedby/errormessage.
  - `errorTexts` (checks.ts:191, new in slice 1) reads the same sources, plus `validationMessage` and err/error/invalid class or id tokens.
  - Folding `screenSignals` into `errorTexts` would change the `NoProgress` fingerprint and the stuck-card wording, which is a behaviour change. Leave both for now and record it as Sprint 4 tech debt.
- **Currency regexes (non-blocking):**
  - `guards.ts:240` `targetKey`: `(?:₹|\$|€|£|Rs\.?)`. Its currency replace is redundant with the `\d+ -> #` that follows, apart from dropping the symbol.
  - `identity.ts` `PRICE`: adds ¥, INR, USD and bracketed counts.
  - `purchaseGuard.ts:87,125`: two more.
  - Each answers a different question (repeat key, name pattern, purchase step), so merging them would couple three behaviours. They are recorded in architecture.md §9. Revisit if a fourth copy appears.
- **Follow-up (Sprint 4, not this gate):** architecture §6 asked to drop result candidates inside `data-tb-volatile` once both slices are in. They now are. Add it to the Sprint 4 backlog.

### Interface drift (doc corrected, no code change)
I updated architecture.md §3.2, §3.6, §3.7 and the new §9:
- `confirm.from` is frozen.
- `NoProgress.visit`/`visited`, and `acted(key, label, counts)` returning "new" | "" | "replan".
- `ClickRepeats.after(key, effective, blocked)`.
- `FailureTracker.failed(url, snapshot, action)` is unchanged (E3). The loop passes `screen.key` as the snapshot.
- `FieldFacts`, `pageFieldValue` and `controlIdentity` added.

## 4. Escalations settled (architecture.md §9)
- E2: keep both stuck-text branches. `interactiveAgent.test.ts:225` passes on the merged tree.
- E3: `FailureTracker` keeps the URL. The architecture text is corrected.
- E4: the dialog tree appears twice in the prompt when a modal is open (capped at 8000 + 16000). Deferred to Sprint 4 (token budget).

## 5. Merge recipe for the Foreman (after the REVISE item lands)

1. Slice 2's author (item 1 below), in `tb-s3a-no-wandering`:
   - `git rebase d709097` (clean; dac20ec is shared and is skipped).
   - Apply item 1 and commit.
   - Run `npx vitest run tests/agentWander.test.ts tests/agentWanderG1.test.ts`, `npx vitest run tests/generalAgent.test.ts` and `npx tsc --noEmit -p .`. Call the new head S2.
2. Slice 3's author, in `tb-s3a-values-names`:
   - `git rebase S2`. It stops once, at d240515, in `src/agent/loop.ts`. Resolve it with the three lines in section 1, then run `git add src/agent/loop.ts && git rebase --continue`. The other 7 commits replay cleanly.
   - Run `npx vitest run agentValues` and `npx tsc --noEmit -p .`. Call the new head S3.
3. Foreman, on `prototype/recorder-browser-worker`:
   - `git merge --no-ff agent/s3a-result-offer`
   - `git merge --no-ff agent/s3a-no-wandering`
   - `git merge --no-ff agent/s3a-values-names`
   - None of the three merges should conflict.
   - If you skip the rebases and merge the original heads instead, the only conflict is the loop.ts identity line. Resolve it as in section 1, and item 1 is still needed.
4. Foreman: run the full suite, `npx tsc --noEmit -p .` and `npm run web:typecheck`.

## 6. Items

1. **tests/agentWander.test.ts:143 (slice 2's author, on top of slice 1).**
   - Change: replace `expect(s.trial!.question).toBeUndefined();` with `expect(s.trial!.stuckReason).toBe('The page shows "14 items +" and "+" is still there, so the goal is not finished.');`, preceded by a one-line comment: the final `stop` after an own click is slice 1's done path (AC5/AC7); no wandering guard fired.
   - Keep lines 144-145 as they are.
   - Why: since slice 1, a `stop` after an own click is evaluated as done (AC7). New text next to a "+" that is still visible must give the stuck card (AC5). The test's intent is that ClickRepeats/NoProgress do not stop 14 effective clicks, and the exact reason pins that intent more tightly than "no question". Lines 144-145 still prove all 14 clicks ran with no re-plan.
   - If the Developer finds the reason string differs (for example the fresh line is cut differently), use the exact string the run produces, as long as it is slice 1's "is still there, so the goal is not finished" reason. A guard reason ("changed nothing", "times", "did not change") must fail the test.

REVISE

---
Plain note:
- **What I did:** trial-merged and trial-rebased all three slices, typechecked both projects, ran the 8 test groups (235/236 pass), reviewed the seams and duplication, and updated architecture.md (§3.2, §3.6, §3.7, new §9).
- **What I assumed:** AC5/AC7 decide the stepper case, so the test changes and the code does not.
- **What I skipped:** the full suite, which the Foreman runs.
