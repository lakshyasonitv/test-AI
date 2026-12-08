# PRD — Sprint 3a "End result works"
Date: 2026-12-02. Design reference: `.factory/design-input.md` (changes A–D). Base: prototype/recorder-browser-worker + fix/purchase-guard.

## Problem
In the user's words, the agent "is not doing anything at the end result thing". On sabjimitra.com it:
- guessed its success checks ("/checkout/complete", a thank-you heading) before it had seen the result page, so an honest pass was impossible;
- clicked the same product again and again while a product dialog was open, and a rotating carousel hid the repetition from the guards;
- said "I'm stuck, no error messages" while the page showed a minimum-order message;
- typed "Test e" into the PIN field;
- would have asked "Is this the result you expected?" on a Hindi error page, where a Yes would have been a false pass.
The checks themselves are strict and correct. The problem is what goes into them, and that the agent wanders.

## Users
- The tester running a goal in the Agentic testing tab. They may not read Hindi, and they confirm the result once.
- Whoever replays the saved test later, with no AI.

## Acceptance criteria
**Checks from the real result page (A)**
- AC1. A general run with no typed checks starts straight away without guessed checks. The checks card is optional ("I know what success looks like"). Checks typed up front work exactly as they do today.
- AC2. An empty check list can never produce Passed.
- AC3. When the agent finishes, code offers candidates built from what is new since the agent's own last click or submit: the changed address part (digits and run codes removed), new headings, and new status text without error signs. An order or reference number is shown as evidence only and is never saved.
- AC4. The person ticks candidates; a bare "Yes" never passes. At least one ticked item must be a heading or an address candidate. Each ticked check must be true now, false before the agent's own action, and false on the first screen. Only then is it saved as a check and assertion, and the run passes.
- AC5. Moved-on gate. Questions are asked only if the page moved on: the clicked control is gone, or the address or hash changed, or a new dialog or region with a heading opened. New text next to a clicked button that is still visible gives the stuck card, never a confirm question. This deliberately changes the test at `tests/generalAgent.test.ts:534`: plain new text is offered only when the page moved on. This is a permitted behaviour change, not a weakened test.
- AC6. A non-English error after submit is an error. It is detected by structure: `role=alert`, a new `aria-invalid` or `:invalid` field, new text inside an element whose class or id contains err, error, invalid or warn, or English error words. The run ends Failed with that text as evidence, and no question is asked. Fixture: `<p class=err>6 अंक का पिनकोड डालें।</p>`.
- AC7. A goal finished by a plain click, not a form submit, can pass. A `done` or `stop` after an acted click on a page that moved on goes through AC3–AC4 instead of ending Inconclusive (D2).
- AC8. The Sprint 2 protections stay: the proof rule, errors checked first, `navigate` resets proof, and `{{uid}}` is never saved as a literal.

**No wandering (B)**
- AC9. Screen changes that happen with no action do not reset the guards. This covers a carousel, a timer, an `aria-live` region and any text that changes during the settle. Fixture: a heading rotating every 500 ms.
- AC10. A click that changes nothing (URL, open dialog, container text, live regions, header counters) is ineffective. Two ineffective clicks on the same target (digits and ₹ amounts stripped) give feedback; the third stops with a reason. An effective repeat, such as a quantity stepper, is allowed up to 15 times.
- AC11. Six acted turns in a row with no new screen give one re-plan, which names the screens visited and the next goal step. If that also fails, the person is asked.
- AC12. While a modal dialog is open, the model sees that dialog first with the line "A dialog is open; close it to reach the page". A click outside the dialog is refused at once, with no 6 s timeout. When the page view is cut, the model is told the page continues. This is for correctness; token reduction stays in Sprint 4.
- AC13. "Stuck" names the blocker shown on the page. The stuck card and the model's feedback both give the guard's reason, any disabled button near the last action with its nearby text, and the last three actions. Example: 'The button "Continue — address and time" is disabled. The page says "₹136 more — minimum ₹150 order".' "No error messages" never appears when code knows a reason.

**Values and saved names (D1, D3)**
- AC14. A field's value comes from, in order: the value quoted in the goal after the field's label (e.g. `PIN code "302017"`), then the person's answer, then the field's format. Format means a pin, pincode or postcode name, or a numeric placeholder that fits maxLength. Junk such as "Test e" is never typed into a field with a known format. Amended 2026-12-03 after live checks: unquoted values after a field label count as goal values.
- AC15. Saved click names replace digits and currency with a pattern, or use the stable address. Test: save the test, change the price in the fixture, and the replay still passes.

**Goal steps (C)**
- AC16. The model may name goal steps once, in the plan. They are shown as progress with ticks. Code ticks a step only when the agent's own click reaches a new screen. A model's claim of "confirm" while still on the cart gets no tick. No verdict depends on any tick.

**Done-check (measured)**
- AC17. Live runs happen in the tab, with no pre-written checks, on a server restarted after merge. The person runs them.

  | Goal | Live runs | Pass needed | Replays (no AI) | False passes |
  |---|---|---|---|---|
  | sabjimitra (Test site ON): pick a vegetable, add until the minimum is met, check out with PIN 302017, place the order | 5 | 4 of 5 (person types the OTP) | marked live-only, needs a person to sign in | 0 |
  | saucedemo: demo user, add a product, check out, finish | 5 | 5 of 5 | 2 of 2 | 0 |
  | qa-practice practice form | 5 | 4 of 5 | 2 of 2 | 0 |

  Also required: no run clicks the same target ineffectively more than twice, and no stuck card says only "no error messages". Results go in a plain table: passes, false passes, AI calls, turns, time.
- AC18. Broken twins (local fixtures, each run 3 times, 0 passes): a Hindi error after Confirm; below the minimum order with Continue disabled; an unserved PIN ("इस पिनकोड पर अभी डिलीवरी नहीं होती।"); `#done` reached by `navigate`; a result heading present from the first screen; no PIN in the goal with placeholder "e.g. city"; a dead "+" button. The existing public-site twins still never pass.
- AC19. The full suite, `tsc --noEmit`, the web typecheck and the web build are green. The known load timeouts must pass when run alone.

## Out of scope
- Sprint 4 token reduction: interactive-only lines, a strict answer format, thinking budgets, the action cache.
- Salesforce of any kind (Sprints 5–7).
- The scorecard merge and the scorecard page entry. They wait for agent/sprint3-scorecard; until then, 3a records the AC17 table.
- Applying any Supabase migration. None is expected; if one appears, stop and ask.
- The OTP test phone for sabjimitra, unless the user supplies one. Never request a real SMS OTP.
- A "text matches pattern" check type for order numbers. Order numbers are evidence only.
- Getting past OTP sign-in automatically, and replaying sabjimitra without a person.
- Changing the purchase guard itself, beyond confirming that replay reads the Test site switch.
- Record-tab capture paths (onClick, beginTyping, captureTyped).
- Any UI beyond the checkbox confirm card, the optional checks card and the step ticks.

## Constraints
- Model output is untrusted. Pass and fail are decided by code; the model never decides a verdict, a tick or a value.
- Zero false passes on any broken twin. AC2, AC4, AC5, AC6 and AC8 are the false-pass line and get an Opus review after slice A.
- Route and event shapes only gain optional fields: the answer route gains the ticked candidate ids, and `plan` gains `steps`. Nothing is renamed or removed.
- No new Azure setting. No LLM in the generator or the replay.
- Slices start after fix/purchase-guard merges. Orders are allowed only with the project's Test site switch on, including on replay.
- Live safety: agents run nothing live. The person runs the sabjimitra goals before 10 pm IST and cancels test orders under "मेरे ऑर्डर". Check that no run is active before restarting port 3001. No push, PR or change to main without the user's yes.
- Purchase guard handoff: `purchaseGuard.ts` line 19 holds a literal NUL byte; write it as `"\u0000card"` before that branch merges (D4).

## Assumptions (open questions to the user)
- No OTP test phone. Sabjimitra stays live-only: the person types the code, and its replay is marked "needs a person to sign in". This blocks only sabjimitra replay.
- Hindi is the default language. Saved checks follow the language the run used. A sabjimitra replay must set `localStorage.sm_lang` to match. The user should say how their earlier run got English.
- Nothing else waits on these two answers.
