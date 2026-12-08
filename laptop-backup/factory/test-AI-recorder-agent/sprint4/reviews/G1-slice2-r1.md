# G1 review, Sprint 4 slice 2 (narrow view + change block), round 1

Branch sprint4/slice2, diff d814afc..sprint4/slice2.

## Results
- tsc --noEmit: clean.
- tests/agentView, agentWander, customDropdown, livePdfTrial: 4 files, 54 tests pass.
- tests/formFillReview, trialReplay: pass. tests/bench.test.ts: 3 failures, all stale-cassette (expected).
- Tests added: none; the author's agentView tests already cover dialog-alone, form view + twin (form="f"), shop nth, change block
  (new screen / added / nothing changed / 15 cap / paragraph before values), secret echo, widen after unresolved, replan, stop (1st widened, 2nd ends), error banner outside the form.

## Checks
- Dialog alone: loop.ts:345, no "page behind" text on the narrowed path (only on widen). OK.
- Form keeps headings/alerts: view.ts MARK marks h1/h2/alert/status, marks cleared in finally. OK.
- Page = interactiveOnly(shown), 16000 cut. OK.
- Change block: loop.ts:348, prompt line before the tree; prev/actionsAtPrompt set after the prompt. OK.
- Widen: set in didNotResolve (loop.ts:~460), on replanNext (loop.ts:336), and on stop while narrowed (loop.ts:464); reset after the prompt (loop.ts:379). OK.
- Verdict/target/guard isolation: grep shows `shown` (loop.ts:337) is read only at 347 and 348 (view and change block) and in prev. interactiveOnly/formView/changeBlock are used nowhere else in src. snapshot, state.screens, afterSnapshot, hadControls, modalScope and guards are unchanged. The other `shown` hits (lines 176-200, 491, 580) are unrelated local variables. OK.
- Redaction: shown = redactSecrets(whole, hidden), form text is redacted, and the whole prompt is still redacted. Tested. OK.
- Deviation / infinite loop: the stop-on-narrowed `continue` is inside `for (; task.turns < skill.maxTurns; task.turns++)` (loop.ts:307), so every skipped stop still costs a turn. The following turn is widened (not narrowed), so a second stop takes the normal throw path. Bounded by the turn cap and by the widen rule. OK.

## Notes (non-blocking)
- The bench stale-cassette failures need a re-record by the owner, outside this gate.

No items.

APPROVE
