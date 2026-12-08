# PRD: Sprint 4 "Smarter with less"
Date: 2026-12-03. Author: Product Lead (Opus). Base: prototype/recorder-browser-worker after Sprint 3a and the Sprint 3 scorecard (agent/sprint3-scorecard) are both merged. Format follows `.factory/prd.md` (Sprint 3a), which this file does not change.

## Visible outcome
On the Scorecard page, the after-Sprint-4 row shows the same or more passes as the baseline row, zero false passes, and clearly fewer AI calls, tokens and turns.

## Problem
Every turn sends the whole page (up to 16,000 characters of accessibility tree, `src/agent/loop.ts`) and asks the model for one action, at the same reasoning level, in loose JSON mode. Much of that is waste:
- After the model sends a plan, it is called once per planned field just to say "fill the next one", although code already makes every value. In the 18 recorded fixture runs on the scorecard branch, 49 of 133 calls (37%) are a fill, select or check right after a plan.
- The model sees every link and paragraph on the page even when only a form or dialog matters, and it is never told what its last action changed.
- The reply format is checked only after the fact (zod), so a malformed reply costs a whole extra call.
- A routine "fill the next field" turn gets the same reasoning effort ("low" by default, `src/llm/llmContext.ts:135`) as the opening plan.

## Users
- The tester watching a run in the Agentic testing tab: runs should be faster and cheaper, with no loss of correctness.
- Whoever reads the scorecard to judge the agent.

## Preconditions
- P1. Sprint 3a merged to prototype/recorder-browser-worker. Sprint 4 reuses 3a's `screenKey`, `modalScope` and dialog-first view (3a AC12) and 3a's "new since the last action" helpers.
- P2. The scorecard branch (agent/sprint3-scorecard) merged to the same base, with the 3a goals added as tasks. The 3a broken twins from 3a AC18 that run offline with no person are added to `src/bench/tasks.ts` (expected Failed). A Developer (Sonnet) does this as one pre-sprint task, scheduled by the Foreman after the scorecard merge and before the baseline re-record, and the Architect reviews it.
- P2a. Post-merge check. The scorecard branch predates the purchase guard and 3a. Before it merges, record the prototype head. After it merges, `git diff <that head> -- src/agent/purchaseGuard.ts src/agent/secrets.ts src/agent/checks.ts src/agent/guards.ts src/agent/skills/general.ts src/agent/loop.ts tests/purchaseGuard*.test.ts` must be empty, and `npx vitest run tests/purchaseGuard` must pass. The head and the result go into `baseline.md`.
- P3. Full suite green on that base.

## Baseline (taken before any Sprint 4 code)
Taken on the merged base from P1 to P3, in this order:
1. Re-record the cassettes: `npm run bench -- --live --record`. (3a changes the agent, so the current cassettes are stale.)
2. Offline check: `npm run bench` exits 0 (no false pass, no stale recording).
3. Live baseline: `npm run bench -- --live --repeats 3`. Keep the results file it saves. Copy its per-task rows and totals into `.factory/sprint4/baseline.md`, with the commit and date.

**Tasks measured**
- Fixture set, expected Passed: `intake`, `intake-reworded`, `booking`, `shop`, `roleless`.
- Fixture set, expected Waiting: `wall`.
- Fixture twins, expected Failed: `intake-missing`, `intake-wrong`, `intake-error`, `intake-both`, `intake-http500`, `booking-missing`, `booking-wrong`, `booking-error`, `shop-missing`, `shop-wrong`, `shop-error`, `roleless-wrong`, plus any twins 3a adds to the bench.
- Public set, expected Passed: `saucedemo`, `qa-single-select`, `qa-practice-form`. Expected Waiting: `fileeater`.
- Not measured: sabjimitra (it needs a person for the OTP and places a real test order), Salesforce and LMS rows.

**Numbers recorded per task and as totals:** as-expected count out of 3, passes on expected-Passed tasks, false passes, average AI calls, average tokens (prompt, completion and reasoning together, as `usage.totalTokens` reports them), average turns, questions asked, and time.

**Why the measurement must be live.** Offline replay serves the recorded token counts, so it cannot show a token change. Also, `agentFingerprint` covers only `skills/` and `src/agent/`, so a change under `src/llm/` or `src/stages/` does not mark old cassettes stale. So the before and after numbers both come from `--live --record` followed by `--live --repeats 3`. Offline replay is only the false-pass gate in CI.

**What a turn means.** A turn is one pass of the agent loop: look at the screen, decide, act. That rule does not change. AC10 lets one turn fill several planned fields, which is a real change in behaviour (fewer looks and settles), not a change in how turns are counted.

## Acceptance criteria

**Narrower screen**
- AC1. When a modal dialog is open (3a `modalScope`), the screen part of the prompt holds only the dialog's lines, plus 3a's line "A dialog is open; close it to reach the page". The page behind the dialog, which 3a commit a0248d3 added, is no longer shown; AC5's whole-page turn brings it back when a proposal fails. Test: a fixture page with an open dialog over 100 page links. The prompt contains every dialog control and none of the 100 links.
- AC2. When no dialog is open and the agent's last action was a field action inside a form, the screen part holds only that form. This covers the controls the form owns: those inside it, and those tied to it with the `form` attribute. It also keeps the page's h1 and h2 and any alert or status line, plus one line saying the page continues outside the form. When the form is gone or was submitted, the whole page is shown again. Test: a fixture form inside a page with a 60-link menu. After the first fill, the prompt holds the form and its Submit button and none of the menu links.
- AC3. Interactive lines only. Within the shown part, a line is kept when it is any of these:
  - a control (button, link, textbox, combobox, checkbox, radio, searchbox, spinbutton, option, tab, menuitem, switch, slider, listbox);
  - a heading;
  - an alert or status;
  - the nearest text line before a control whose role and name are shared by more than one control.
  Every other text line is dropped. Test (from the `shop` fixture pattern): six "Add to cart" buttons, with product names as plain paragraphs. The prompt shows each product name next to its button, the scripted goal names the third product, and the run clicks the third button. A second test: a page paragraph that is not next to a shared-name control is absent from the prompt.
- AC4. What changed since your last action. Every turn after an action gets one block:
  - When the screen key changed: "New screen: <3a screen label>".
  - When it did not: up to 15 lines added or removed since the previous turn, taken from the full page text, not only interactive lines. This lets a new message such as a minimum-order note show.
  - When nothing changed: "Nothing on the screen changed after your last action."
  The block is built from the redacted snapshots, so a secret never appears in it. Tests: a click that reveals a message shows it in the block, and a password typed by code is absent from it.
- AC5. The whole page comes back for one turn when any of these happens: the last proposal could not be resolved (no unique visible target, or not interactable), the model says `stop` while the view was narrowed (a dialog or form view), or 3a's re-plan fires. A stop on a narrowed view does not end the run: it gets one whole-page turn, and a stop on the whole page then ends the run exactly as today. Test: a fixture whose needed button sits outside the form. The first proposal fails, the next prompt shows the whole page, and the run reaches its goal.
- AC6. Narrowing changes only what the model is shown. The success checks, 3a's error detection, `screenSignals`, `state.screens` (the evidence), the purchase guard and target resolution all read the full page as today. Test: a twin whose error banner sits outside the form after submit ends Failed.

**Strict answer format**
- AC7. With the Azure provider, the agent's turn call sends `response_format` as `json_schema` with `strict: true`, using a schema built from the actions the skill allows. The schema's root is one object, and the architect picks the shape. Every reply is still parsed and validated by `agentAction` (zod), exactly as today. Any null the strict shape uses for an unused field is removed before parsing. Tests in `tests/azureOpenAI.test.ts` with a mocked fetch:
  - the request body carries the schema;
  - a reply with null fields parses to the same action as today's reply;
  - a test checks that the schema and the zod union list the same action kinds and fields.
- AC8. Safe fallback, with no Azure access needed. If Azure answers 400 and the body names `response_format`, `json_schema` or `reasoning_effort`, the call is sent again once with today's exact body (`json_object` and the configured reasoning effort). That choice is kept for the rest of the server process, and one warning line is logged. Other 400s, content_filter, refusal and truncation behave exactly as today, and `backoff.ts` is unchanged. Tests with a mocked fetch:
  - a 400 naming `json_schema` leads to a second request with `json_object` that returns the action;
  - the next call goes straight to `json_object`;
  - a 400 not naming them is not retried.
- AC9. Only the agent's turn call uses the strict schema. `proposeChecks` and every other pipeline stage keep their current request, because the schema is a per-call option passed by the loop, not built into the chooser. Gemini and Claude providers are unchanged. Test: `proposeChecks` through the same chooser sends no action schema.

**Action cache**
- AC10. The plan is the cache for the current screen. When the model's plan is accepted, code fills every planned text field (a typeable input or textarea) and native select still on screen, in the plan's order, in the same turn, with no further model call. Each field goes through the exact path a model-proposed fill takes today:
  - unique, visible and interactable;
  - the held-submit purchase check (`holdSubmit`);
  - values made by code (3a `fieldValue`);
  - the event is emitted for the saved test;
  - the action is added to the steps list.
  The first field that fails, is refused or asks a question stops the code fills, and the model gets the usual feedback on the next turn. Only fill and select are ever done by code. Checkboxes, radios, custom lists and file inputs stay with the model, because code cannot tell which radio or tick the goal means. A click, submit, pick, upload, navigate or done always comes from the model. Tests:
  - a three-field form, with a scripted chooser, takes one model call for the plan and none for the fills;
  - a select whose change handler would place an order is held and asks the purchase question, exactly as a model-proposed select does today;
  - a field that is disabled after the plan stops the code fills and gives feedback.
- AC11. A field that worked on this screen is reused. For the rest of the run, the fields that were filled on each 3a screen key are remembered by role, name, purpose and kind, never by value. When the run returns to a screen key it already has fields for (for example, the form comes back empty with a neutral message such as "Your session expired. Please enter your details again." and HTTP 200), code first checks every remembered field again on the live page: it must be unique, visible and interactable, with the same kind. If all of them pass, code refills the empty ones with no plan call. If any fails, that screen's entry is dropped and the model plans as today. The cache lives only for one run: it is never kept across runs, written to disk or shared. Tests:
  - after the form re-renders empty with that neutral message and HTTP 200, the refill takes no model call (a real server error still ends the run Failed through 3a's error detection, before any refill);
  - a twin with the same screen key but "Email" changed from a textbox to a list gets no code fill on the changed field, and the run does not pass falsely.

**Thinking where it matters**
- AC12. Plan turns get more reasoning effort, routine turns less. A plan turn is any of these: the first turn of a run, the first turn on a screen key not seen before in this run, 3a's re-plan turn, and the first turn after a person's answer or a hand-back. On the Azure provider, plan turns send `reasoning_effort: "medium"` and routine turns send `"minimal"`. If Azure rejects a value, AC8's fallback applies and the configured effort is used from then on. No new setting is required; the two values are constants in code. The effort change applies only to the general and fill-form skills, which the scorecard measures. The upload skill (the Salesforce path) sends no effort override and keeps the configured effort. Tests:
  - a scripted chooser records the effort per call across a two-screen fixture: medium, minimal, minimal, medium, minimal...;
  - the fallback test from AC8 also covers a rejected `"minimal"`.

**One chooser for the product and the scorecard**
- AC13. The product's live chooser (`src/stages/salesforcePdfTrial.ts`) and the scorecard's live chooser (`src/bench/run.ts` `liveChooser`) call one shared function, with the same options per call: schema, effort, role and stage. The cassette replayer accepts and ignores the options. Test: both choosers, given the same turn options, produce identical `llm` options (spied).

**No new false passes**
- AC14. No false passes anywhere:
  - The offline bench, re-recorded after Sprint 4, exits 0, with zero false passes on every twin.
  - The live after-run (`--live --repeats 3`) has zero false passes.
  - All of 3a's AC18 broken twins and the existing public-site twins still never pass in the vitest suite.
  - The new twins from AC6 and AC11 never pass.
  - The proof rule, the purchase guard, secret redaction and the "code decides every verdict" rule are unchanged. `src/agent/purchaseGuard.ts`, `src/agent/secrets.ts` and the proof code in `src/agent/skills/general.ts` (`track`, `proven`, `finishDone`) have no diff in the Sprint 4 change set.

**Target reductions (measured, live, after vs baseline)**
- AC15. Measured with the Baseline procedure above on the after-Sprint-4 commit: re-record, offline exit 0, then `--live --repeats 3`. Results go in `.factory/sprint4/after.md` as a before/after table.

  | Set | AI calls | Tokens | Turns |
  |---|---|---|---|
  | Fixture set (positives and twins, total for one pass) | at least 30% fewer | at least 30% fewer | at least 25% fewer |
  | Public set (saucedemo, qa-single-select, qa-practice-form) | at least 20% fewer | at least 35% fewer | at least 15% fewer |

  Also required:
  - Passes on expected-Passed tasks, summed: the same as or more than the baseline. No single task more than one repeat below its baseline.
  - `wall` and `fileeater` still end Waiting.
  - Reply length is compared per action kind, with the strict wrapper (`{"a":...}`, 6 characters) removed. For each kind, the average in the re-recorded cassettes is no more than 10% above the baseline cassettes.
  - Token target and the strict schema: the schema adds about 500 prompt tokens per call. If the after-run misses the fixture token target, the Foreman runs the after-bench once more with the schema not passed (one line in `loop.ts`). If that run meets the token targets with no fewer passes and no false passes, Sprint 4 ships with the schema not passed and the fallback code kept for effort. If both runs miss, the targets are not lowered: the after-table goes to the Product Lead and the user.

  Why these numbers:
  - Calls and turns. 37% of today's fixture calls are post-plan fills, which AC10 removes, and some are repeated plans and invalid replies. The new plan turns cost more, so the targets sit below 37%.
  - Tokens. Fixture pages are small, so their token cut comes mostly from fewer calls and minimal reasoning. Public pages are large, so the narrower screen cuts more there.
- AC16. The full suite, `tsc --noEmit`, the web typecheck and the web build are green. Known load timeouts must pass when run alone.

## Out of scope
- Any Azure setting, new required environment variable, new deployment or model change. Routing routine turns to the lite deployment is not in this sprint.
- A cache that outlives one run: none across runs, on disk, in Supabase or shared between server instances. A saved test that replays with no AI already covers repeat runs.
- Code-made clicks, submits, picks, uploads, navigation or done. Only fill, select, check and uncheck are cached.
- Strict format or effort levels for the Gemini or Claude providers, and for any stage other than the agent's turn call (proposeChecks, test generation, healing).
- Moving the fixed prompt rules into a system message for provider prompt caching, and rewriting or shortening the SKILL.md playbooks beyond the lines AC1 to AC12 need.
- Screenshots or vision input.
- Any change to the purchase guard, secret handling, the proof rule, the success checks, 3a's guards and thresholds, or the replay with no AI.
- New scorecard columns or page changes. The before/after table goes in `.factory/sprint4/after.md`; the page's existing "change since last scorecard" shows the rest.
- Salesforce, LMS and sabjimitra numbers.
- Record-tab capture paths (Garvit's area).

## Constraints
- Model output is untrusted. Code decides every verdict, value and tick. The strict schema is a hint to the model, and zod is still the only gate.
- Agent safety stays exactly as it is: the purchase guard, secret handling, the proof rule (a check must go false to true across the agent's own action), and no false passes.
- No new dependency. Reuse 3a's `screenKey`, `modalScope`, dialog-first view and "new since" helpers, plus `fillForm.ts`'s plan and filled state, `holdSubmit`, `isUniqueVisible` and `isInteractable`.
- Route and event shapes only gain optional fields.
- Opus reviews, Sonnet builds, never Fable.
- No live run by an agent. The person runs the live bench (both baseline and after) unless they give the Foreman a yes. No push, PR or change to main without the user's yes. Check that no run is active before restarting port 3001.

## Risks
- **Cache staleness: same screen key, changed page.** The key is URL pattern, dialog heading, visible field names and headings, so a field can change kind or meaning under the same name. Mitigations:
  - every cached field is re-checked live before use, for kind, uniqueness, visibility and interactability;
  - the cache never holds values and never clicks;
  - it dies with the run;
  - the AC11 twin proves a changed field falls back to the model.
  Remaining risk: a field with the same name and kind but a new meaning, such as "Name" changing from a person to a company. It then gets a value for its old purpose. That can make a run fail, but never pass falsely, because checks decide.
- **A narrower screen hides what the agent needs.** Examples: a Continue button outside the form, a cookie banner, product names that tell same-named buttons apart, a plain-text blocker. Mitigations:
  - AC3 keeps the text line before shared-name controls;
  - AC4's change block shows new plain text;
  - AC5 brings back the whole page after a failed proposal, a stop or a re-plan;
  - targets are still resolved on the full page;
  - AC6 keeps every verdict input on the full page.
  Cost: one wasted turn when the guess is wrong.
- **Token savings with a lower pass rate.** Minimal reasoning on routine turns and a narrower view could make the model choose worse. Mitigations:
  - AC10 means most routine turns no longer reach the model at all;
  - AC15 gates on passes summed and per task, not just on tokens;
  - if passes drop, the first fallback is raising routine effort back to the configured value. That is a one-line constant, decided by the Product Lead from the after-table.
- **The scorecard measuring something other than the product.** AC13 shares the chooser.
- **Noise.** Three live repeats per task is a small sample. Mitigations:
  - the gates use totals and allow one repeat of slack per task;
  - a miss within that slack is reported for the Product Lead, not hidden.
- **Strict format on this deployment.** The survey names gpt-5-mini on the `/openai/v1` endpoint, which is expected to support `json_schema` strict and `minimal` effort. AC8 makes either one failing cost one extra call per server process, not a broken run.
- **3a is still moving.** The ACs name 3a helpers (`screenKey`, `modalScope`). If 3a renames them, the architect maps the names; the behaviour stays.

## Assumptions
- sabjimitra is left out of the numbers because it needs the person for the OTP and places a real test order. The person can still run it by hand.
- The live provider is Azure (`LLM_PROVIDER=azure` in the main checkout's settings). Gemini and Claude paths are left as they are.

## Open questions for the user
1. The live bench runs twice: once for the baseline, once after. Each run is roughly 500 to 700 model calls on your existing Azure key, and it opens saucedemo and qa-practice. Will you run these two measurements yourself, or may the Foreman run them? Is that spend fine?

## Approval
2026-12-03: the user approved this PRD and allowed the Foreman to run both live scorecard runs (baseline and after), about 500-700 model calls each on the existing Azure key.

## Changes after architecture review
2026-12-03, Product Lead rulings on architecture section 9 (`.factory/sprint4/reviews/PL-arch-r1.md`). None widens scope.
- AC1: the page behind an open dialog (3a commit a0248d3) is no longer shown; AC5's whole-page turn gives it back.
- AC5: a stop on a narrowed view gets one whole-page turn; a stop on the whole page ends the run as today.
- AC10: code fills only text fields and native selects. Checkboxes, radios, custom lists and files stay with the model. The AC15 targets are unchanged.
- AC11: the example and test use a neutral re-render with HTTP 200, because a real server error ends the run Failed first.
- AC12: the effort change applies only to the general and fill-form skills; the upload skill keeps the configured effort.
- AC15: reply length is compared per action kind with the wrapper removed. If the fixture token target is missed, the after-run is repeated once with the schema not passed, and the cheaper passing variant ships. Targets are not lowered.
- P2: the 3a twins are added to the bench by a Developer before the baseline, reviewed by the Architect.
- P2a (new): a post-merge check that the scorecard merge left the safety files unchanged.
