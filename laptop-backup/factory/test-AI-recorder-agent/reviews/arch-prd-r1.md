# Product Lead review of the architecture, round 1 (Sprint 3a)
Inputs: .factory/prd.md, .factory/architecture.md, .factory/slices/1-result-offer.md, 2-no-wandering.md, 3-values-and-names.md. The existing tests were read at tests/generalAgent.test.ts:254-340 and 505-540.

## 1. Every AC maps to a slice; nothing goes beyond scope
| AC | Where | OK |
|---|---|---|
| AC1–AC8 | Slice 1 (decision table, offer, ticks, errorTexts, stopMeansDone, navigate kept) | yes |
| AC9–AC13, AC16 | Slice 2 (screen key and quiet window, click effect, re-plan, dialog first and cut notice, blockers, goal steps) | yes |
| AC14, AC15 | Slice 3 (fieldValue order, priceFreeIdentity) | yes |
| AC17 | Foreman and the person (live runs, plain results table) | yes |
| AC18 | Split across slices: Hindi error, unserved PIN, navigate, first-screen heading (1); below minimum, dead "+" (2); "e.g. city" PIN (3) | all 7 twins present |
| AC19 | Each slice for its own files; the Foreman for the full suite | yes |

Scope check:
- No pattern check type, no Salesforce, no scorecard, no migration and no Azure setting.
- The Sprint 4 snapshot work is excluded by name in slice 2.
- `purchaseGuard.ts` is untouched, and the NUL byte (D4) is already fixed on its own branch.
- The `plan.fields` default `[]` is the smallest change that lets a plan carry steps only, and the fill-form plan rule is kept, so it is in scope.
- The UI is limited to the optional checks disclosure, the tick card and the step list, as AC1, AC4 and AC16 require.

Nothing is gold-plated.

## 2. The `proposeChecks: true` opt-in against AC1: matches
- Runs with no typed checks start at once.
- Typed checks keep today's path: the already-true refusal, the freeze, and "Not met" when no own action happened (decision table rows 4, 6, 7 and 8).
- Keeping the old proposal behind an opt-in that the UI never sends is retained code, not new scope. Delete it once nothing calls it, as architecture section 6 says.

## 3. The ticked-candidates route against AC4: matches
- Only shown ids are accepted.
- A non-empty tick needs a url or heading item; a text-only tick gets a 400.
- An empty tick, including a bare "Yes", ends Failed.
- `resolveConfirm` re-checks each tick three ways: true now, false in `t.act`, and false in `t.first`. Any miss gives Inconclusive, never Passed.
- Check objects never leave the server, and the only new field is the optional `ticked`.

## 4. Rulings on the existing test changes
- **:534 expects the stuck card. APPROVED.** AC5 names this change.
- **:285 ticks the heading instead of a bare Yes. APPROVED, on two conditions:**
  - Only the question shape (`options` ["Yes","No"] and the "Is this the result you expected?" text) and the answer call may change.
  - Every other assertion stays, including the `confirmedText` assertion. If `confirmedText` becomes the label (`Heading "..."`), the builder must say so in the slice report instead of quietly editing the expected value. My preference is that `confirmedText` keeps the plain confirmed text, so the assertion stays as it is.
- **:254 and :515 gain `proposeChecks: true`. APPROVED.** This is setup only, and every assertion stays.
- **:313 ("No" fails) and :326 (timeout).** These must stay unchanged, as the architecture says.

## 5. Known limit: a rotating heading offered as a candidate
**Acceptable for 3a.**
- It cannot cause a pass on its own: errors are checked first, the moved-on gate applies, the item must be false before the action and on the first screen, and the person must tick it.
- The real risk is a flaky replay, and the AC17 replays would show that.

Condition: the Foreman adds the follow-up (drop candidates inside `data-tb-volatile`, `[aria-live]`, `[role=marquee|timer|status]` or a carousel) to TECH_DEBT.md once slices 1 and 2 have merged. The user is told about the limit at G5.

APPROVE
