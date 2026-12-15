---
project: testbench-agentic
type: sprint-plan
finish_line: Director-ready agent demo on the live Azure site
sprint_length: 1 day
updated: 2026-12-02
---

# Agentic testing sprints

**Finish line:** a director watches the AI agent on the live Testbench site run real tests end to end
(a public form with a file upload, Salesforce records and flows on the dev org, an LMS flow), get
guided by a person when it is unsure, save the tests, and replay them with no AI.

**Rules for every sprint**
- One day each. Each sprint ends with something you can see and try in the **Agentic testing** tab.
- Built on `prototype/recorder-browser-worker` (checkout `Documents\testbench\test-AI-recorder-agent`).
- Sonnet builds, Opus reviews and debugs. Full test suite green before merge. Pushed only after review.
- Garvit owns the Record tab and recording/upload capture. These sprints touch only the agentic part.
- Status values: `planned`, `in progress`, `demo ready`, `done`, `blocked`.

## Board

| # | Sprint | Visible outcome | Status |
|---|---|---|---|
| 0 | Agent reads the page before acting | fileeater: the agent sees the form, plans, fills | done |
| 1 | Interactive agent + new run layout | Screen in the middle, steps and questions on the right; you pause, take control, hand back, answer | done |
| 2 | One goal box, any task, definite verdicts | Any goal runs; every run ends Passed or Failed with evidence; 3 public sites pass | done |
| 2b | Replay without AI, fileeater, custom dropdowns | Saved saucedemo and qa-practice tests replay green with no AI; fileeater goal reaches a verdict; role-less dropdowns work | demo ready |
| 3 | Agent scorecard | A results page with pass rate, false passes, AI calls | in progress |
| 3a | End result works | Your real goals reach the right result: checks taken from the real result page you confirm once; no wandering; sabjimitra checkout (test-site switch on) and two public sites pass end to end | done 2026-12-03 |
| 4 | Smarter with less | Scorecard shows fewer AI calls and turns for the same passes | planned |
| 5 | Salesforce records | "Create a Case ... owner is TB Escalations" passes on the dev org | planned |
| 6 | Salesforce flows and lookups | Discount screen flow, close-date error, lookup pass | planned |
| 7 | Regression from agent tests | A suite of agent-saved tests re-runs, checks data, cleans up | planned |
| 8 | Discover the site | "Explore this site" builds a map and suggests tests | planned |
| 9 | Self-healing with approval | A changed button: agent proposes a fix, you approve | planned |
| 10 | Live and demo | Same demo on the live Azure site, dry run of the script | planned |

---

## Sprint 0: Agent reads the page before acting

**Why:** on fileeater the agent looked before the page had loaded, saw no form, clicked a hidden
"Skip to form content" link, and the timeout ended the run.

**Visible outcome:** start a "Fill and submit a form" run on fileeater in the Agentic testing tab. The
agent's first step is a plan listing the form's fields, then it fills them. A failed click shows as a
note in the activity and the agent tries something else instead of stopping.

**Tasks**
- [x] Fill-form skill: code makes the values, guarded submit, any accepted file type, code verdict (f25a7df)
- [x] Wait for the page to settle before each look; plan-first enforced; failed clicks become feedback; skip links refused (07eea11)
- [x] Opus review of f25a7df + 07eea11: not safe yet (1 high, 4 medium, 2 low)
- [x] Review findings fixed (52e7641, 9 new tests), merged (ae15220), app restarted
- [ ] Live check in the tab on fileeater (both its applicant form and its sign-in variant)

**Done when:** the live run shows a plan, filled fields and either a verdict or a clear pause, never a
timeout error as the result.

**Notes:** the builder's 3 live runs met a fileeater sign-in page (Email + Password) and paused for a
person, as designed. Sprint 1 makes that pause useful.

---

## Sprint 1: Interactive agent

**Visible outcome:** during a run you can
1. press **Pause / Take control**: the live screen unlocks, you click and type yourself;
2. press **Hand back**: the agent reads the page again and carries on;
3. see a **question card** when the agent is unsure ("Two buttons could submit this form, which
   one?"), answer it, and watch it continue;
4. see "I'm stuck. The form shows ... What should I do?" instead of an Inconclusive result.

**Tasks**
- [ ] `ask` action: question + options + free text; run status `needs_input`; answer fed into the next turn
- [ ] Pause / take control / hand back (server routes + run view buttons); agent re-reads the page after hand-back
- [ ] No-progress and repeated failures ask the person before giving up
- [ ] Sign-in pause uses the same take-control flow (you sign in, then hand back)
- [ ] An answer that applies to the site is offered as a fact for the site map (saved only if approved)

**Done when:** on fileeater's sign-in variant you sign in during a pause, hand back, the agent fills
and submits the form and the run passes; and a scripted fixture shows the question card end to end.

---

## Sprint 2: One goal box, any task

**Why:** today the agent offers two fixed task types (attach a file, fill a form), each with its own
built-in pass check. Other agentic tools (testRigor, mabl, Momentic, Explorbot; ACCELQ and Copado CRT
with general actions) take any goal. Ours must too, without letting the AI decide pass or fail.

**Visible outcome:** one goal box, no task type. Before it runs, the agent shows a **Success checks**
card (for example "the text 'Thank you for your order' is visible", "the cart badge shows 1", "the
address contains /confirmation"); you can edit or remove checks, then it runs. These goals pass end to
end, each saved and replayed green twice with no AI:
- fileeater: fill the applicant form, upload a file, submit, see the confirmation
- www.qa-practice.com: a form with dropdowns, radio buttons and a date
- saucedemo: log in with the public demo user, add a product, check out, see "Thank you for your order"

**Tasks**
- [x] One general skill with all actions: click, fill, select (native and custom dropdowns), check/radio, date, navigate (same site), upload, scroll, ask, submit (guarded)
- [x] Goal → success checks (visible text, element visible, address contains, element count/text; Salesforce record value via API later), shown for approval; code runs every check
- [x] Code picks a specialist skill (form, upload, Salesforce record) automatically when the goal fits; the person never picks a type
- [x] Values by code, never the model (names, unique emails, phones, dates)
- [x] Saved checks become the replay's assertions; replay uses no AI
- [x] A broken twin for each site task must not pass (fixtures: missing confirmation, error, wrong value)
- [x] New test pipeline fixes (from run 2026-12-01T13-31-26-329Z-1d67c749 on sabjimitra.com): auto-correct an assert whose text sits in the target instead of the value; a failing case is reported in plain words and never crashes the whole run; OTP/SMS logins detected early ("This site sends a one-time code. A person has to enter it.")
- [x] Definite verdicts: every run that reaches the end is Passed or Failed with evidence per check. If no check matches but the page clearly changed after submit, the agent asks you "Is this the confirmation you expected?" and your answer decides and becomes the saved check. Inconclusive only when the run could not reach the end.

**Still open (moved to Sprint 2b):**
- [ ] Saved tests replay green with no AI: blocked today by sign-in done by hand and same-named controls picked by position (marked not replayable)
- [ ] fileeater served its sign-in page, so its goal has not reached a verdict yet
- [ ] Custom dropdowns with no ARIA roles (qa-practice State/City) cannot be targeted

**Done when:** all three goals show Passed in the tab with their checks, and their saved tests replay
Passed twice.

---

## Sprint 3: Agent scorecard

**Visible outcome:** a **Scorecard** page in the Agentic testing tab listing each benchmark task with
pass/fail over 3 repeats, false passes, AI calls, tokens, turns and time, plus the change since the
last scorecard.

**Tasks**
- [ ] Task set: the 3 public sites, the 13 Salesforce sprint prompts, a few LMS goals
- [ ] A "broken twin" for each fixture task (missing confirmation, wrong value, error after submit); the agent must never pass one
- [ ] Runner: replayed AI answers in CI (free), live mode on demand
- [ ] Results saved per run; page reads them

**Done when:** the scorecard shows today's numbers, and zero false passes on the broken twins.

---

## Sprint 3a: End result works

**Why:** the user's live runs do not reach a correct end result. On sabjimitra.com the agent guessed its success
checks ("/checkout/complete", a Hindi thank-you heading) before ever seeing the result page, clicked the same
product five times, and said "I'm stuck" with no error on the page. Strict checks (rightly) refuse to fake a pass,
so guessed checks make good runs fail.

**Visible outcome:** in the Agentic testing tab, these goals end with the right result, and their saved tests replay green:
- sabjimitra.com: pick a vegetable, add to cart, check out and place the order (project switch "Test site" on)
- saucedemo checkout; qa-practice practice form

**Tasks**
- [ ] Design (Opus): diagnose the sabjimitra run and the general causes; propose the smallest changes
- [ ] Checks from the real result page: the first run goes to the end, shows the final page, the person confirms once; that becomes the exact saved check
- [ ] No wandering: code detects repeated actions and no progress toward the goal, then re-plans once or asks
- [ ] The three goals added to the scorecard as live tasks

**Done when:** the three goals pass end to end in the tab, and replay green with no AI.

---

## Sprint 4: Smarter with less

**Visible outcome:** the scorecard shows the same or more passes with fewer AI calls, tokens and turns
than Sprint 3's numbers.

**Tasks**
- [ ] Show the model only the open dialog or form, interactive lines only, plus "what changed since your last action"
- [ ] Strict answer format (checked once on our Azure deployment first)
- [ ] More thinking for the plan step, little for routine steps
- [ ] Action cache: a field that worked on this screen is reused without an AI call

**Done when:** scorecard before/after shows the drop, with no new false passes.

---

## Sprint 5: Salesforce records

**Visible outcome:** on the dev org project (bound connection, no hand sign-in) the agent runs
"Create a Case with Subject Urgent Outage, Priority High and Case Origin Phone, then verify the Case
Owner is TB Escalations", passes, and the saved test replays signed in with no person.

**Tasks**
- [ ] create-record and edit-record skills; code checks the plan against the org (fields, picklists, rules, flows)
- [ ] Values by code; record names carry a run code; pass decided by reading the record through the API
- [ ] Agent may Save/New only in sandbox, scratch and Developer Edition orgs, only on forms it opened
- [ ] Records it creates are cleaned up

**Done when:** Sprint 3 Case prompts (S3-1, S3-3, S3-4) pass live and on replay.

---

## Sprint 6: Salesforce flows and lookups

**Visible outcome:** the Request Discount screen flow (15% applied, 25% needs approval), the "Close Date
cannot be in the past" error, the Lead rating flow and a lookup to a record created earlier all pass.

**Tasks**
- [ ] Fixed routines for picklists, lookups, dates and flow screens (the AI says what, code does how)
- [ ] Error-path checks matched to real validation rule messages
- [ ] Complex tasks split into sub-steps by code, one re-plan per failed sub-step

**Done when:** all 13 Salesforce sprint prompts pass on the scorecard.

---

## Sprint 7: Regression from agent tests

**Visible outcome:** select the agent-saved tests in a suite, run them unattended: each signs in, runs
with no AI, re-checks the saved data in Salesforce and deletes its records; an expired connection
shows as "blocked, needs attention".

**Tasks**
- [ ] Replays run the data checks and cleanup (today only authoring runs do)
- [ ] Unattended run from the suite page; results in History

**Done when:** a 6-test agent suite runs green twice in a row with no AI calls.

---

### Sprint 7 plan (2026-12-12 overnight, Opus planner; offline proof only, live check in the final round)

Exists: replays make no model calls; POST /api/replay/unattended takes suiteId+caseIds; an expired/missing connection makes cases blocked+needsAttention; replays log created Salesforce records (SF_RECORDS_HELPER). Missing: replays never run the data checks or cleanup (only orchestrator.ts:839-911 does); agent-saved tests have no form object for typedValues; no selection-unattended UI; nothing shows needsAttention.
S7-1 shared after-run module src/stages/salesforcePostRun.ts (lifted from orchestrator, same behaviour) + cautious agentFormValues fallback ("not checked" unless exactly one created object and one Save). S7-2 replays check and clean (flag REPLAY_SALESFORCE_CHECKS, default off; deletes also need project cleanup_enabled), stand-in org on 127.0.0.1 with a fake REST API, 6 agent-shaped IRs run twice green with 0 model calls. S7-3 "Run N selected unattended" (SuitePage). S7-4 show blocked/needs attention, data checked N/N, records removed (CaseCard, History). S7-5 route-level proof.
Defaults taken (user to confirm): saved data = typed values + deleted; prove offline with hand-built IRs (goal runs cannot sign in to Salesforce until Sprint 5); new flag REPLAY_SALESFORCE_CHECKS; org model read live per replay.
---

## Sprint 8: Discover the site

**Visible outcome:** "Explore this site" on a project walks the main screens, fills the **Site map**
tab (pages, forms, fields, buttons), and proposes test cases you can run with one click. A second run
on the same site needs fewer AI calls.

**Tasks**
- [ ] Explorer run that adds to the site map (hints only, never evidence)
- [ ] Site map tab: view, correct, delete entries; approve facts
- [ ] Suggested tests from forms, validation rules and flows
- [ ] Agent looks things up in the map during runs

**Done when:** exploring fileeater and the dev org produces a map and at least 5 sensible suggested tests each.

### Sprint 8 plan (2026-12-12, after Sprint 4 lands; no live runs until the final testing round)

Evidence (demoblaze run c83a1b67): the map already observed "Alert: Product added" (t13) and "Alert: Please fill out Name and Creditcard." (t17), but alerts are never cases (decision 2026-12-09: an alert's text is never on the page, so a page-text check can never pass). Delete in the cart was refused. So the 8 suggestions were only "click X, see heading".

1. Deterministic fixes in src/explore/suggest.ts (no model; checked free with a before/after suggestion list over the 36 stored maps):
   - a stuck question ("How do I get past Close?") never becomes a case: structural marker set where the frontier item is made, not a regex on `why`;
   - screen names shared with siteHints (cart = "Cart", not "Products · Total"; wizard steps keep their own headings);
   - field names: the "Total: 360 Name:" label bug (nearest label, not labels[0]);
   - change cases that assert one data item of a list ("Laptops shows MacBook air") get an honest title or a structural check;
   - the duplicate setup entry removed.
2. New assertion "alert shown" (IR + generator + executor + replay + step text in BOTH stepText.ts and public/app.js): the spec listens for the browser alert around the action and checks its text. Unlocks: "empty order is refused", "add to cart confirms", from what the map already observed. Generator change is run for real on a synthetic HTML page in a headless browser (D-19), not on a live site.
3. New case kinds from existing map evidence: setup then open the screen it changed ("Add to cart, then the cart shows a row"), refusal from an alert, journeys that end on an alert.
4. Model test plan (flag EXPLORE_TEST_PLAN, default off; new POST route, tester role; never in suggest() or the GET route): one call reads the redacted map + the deterministic list, ranks and titles cases by purpose, proposes new cases ONLY as compositions of transition/state ids, and lists gaps in plain words ("Delete was refused: allow it on a test site to test removing items"). Code rebuilds every step from the ids; an expectation not observed in the map is marked unconfirmed and cannot be saved as passing until a first replay confirms it. Stored per map revision + model + prompt. Saving goes through the existing siteCases path.
5. Explorer changes (flag-gated, unverifiable until the testing round): on a Test-site project, allow Delete/remove in the cart; record what a changed screen shows after a setup.
6. Deferred to the testing round: the Sprint 8 done-when (fileeater + dev org, 5 sensible tests each) needs live runs. Goal runs adding screens to the map with approval: in this sprint only if time allows, else Sprint 9 prep.

---

## Sprint 9: Self-healing with approval

**Visible outcome:** rename a button on a fixture site; the saved test fails; the agent finds the new
button, re-runs, shows "passed (healed, needs review)" with a before/after line; you approve and a
new version is saved.

**Tasks**
- [ ] Heal job using the existing heal check (only the broken step's target may change)
- [ ] Approve / reject in the case page
- [ ] Approved heals update the action cache

**Done when:** the rename demo works, and a heal that would change a check is refused.

---

### Sprint 9 plan (2026-12-12 overnight, Opus planner)

Exists: healDiffAllowed / healStepDiffLines (src/agent/healDiff.ts, pure, unused in production); updateCase with expectedVersion 409; ProposalView diff. Missing: heal job for saved tests, picking a fully renamed control, approve/reject on the case page, any persistent action cache.
S9-1 src/stages/savedTestHeal.ts, flag SAVED_TEST_HEAL (default off): refuse checks/visits/first step/upload/no target; deterministic name tiers; healed IR must pass healDiffAllowed and the purchase guard; re-run with no model; writes heal-proposal.json. S9-2 src/agent/healPick.ts: one model call picks an index from a code-made candidate list; code validates. S9-3 src/server/healRoutes.ts (Garvit's route paths from origin/feat/qa-all-features, new module): POST heal (202), GET proposal, approve (version must match, healDiffAllowed again, updateCase), reject. S9-4 HealReview on the case page, "Passed (healed, needs review)" chip.
Defaults taken (user to confirm): new module, Garvit's paths and heal-proposal.json name (tell Garvit); heal starts from a button, never in unattended runs; replay case stays failed + optional healReview; "update the action cache" = the new case version (no persistent cache exists); healed target saved as role+name only.
---

## Sprint 10: Live and demo

**Visible outcome:** the director demo runs on the live Azure site: fileeater form + upload, a
Salesforce Case with owner check, the discount flow, a pause where you guide the agent, saving, a
regression replay with no AI, and the scorecard.

**Tasks**
- [ ] Apply the Supabase migrations (project sign-in, site map) after you approve the SQL
- [ ] Pull request from the prototype branch to main, after your approval
- [ ] Deploy, smoke-test on the live site
- [ ] Demo script and one dry run with you

**Done when:** the dry run on the live site goes through without manual fixes.

---

## Log

- **2026-12-01:** Plan written. Sprint 0 in progress: 07eea11 (settle, plan-first, failed-click feedback, skip links) built, full suite 3537 passed; live fileeater runs reached a sign-in page and paused as designed.
- **2026-12-01:** Sprint 0 review (Opus) started on f25a7df + 07eea11. Sprint 1 build started in parallel on branch agent/interactive (worktree tb-interactive, based on 07eea11): pause, take control, hand back, ask action with question card, stuck asks instead of failing, remember-for-this-site facts.
- **2026-12-01:** Sprint 0 review found a HIGH false-pass risk (the model could rewrite the success text after submitting) plus a submit-guard bypass via plain click, formaction off-origin, a review page passing early, a literal uid in the saved check, slow settle, and a double upload step. Fixes in progress; nothing merged until they pass.
- **2026-12-01:** Sprint 2 redefined as "One goal box, any task" (general agent + success checks approved by the person, code runs them). Sprint 1 now also includes the new run layout: live screen in the middle, steps and questions on the right, summary on the left. Record and Agentic testing added to the classic UI menu (merged, 76b82da).
- **2026-12-01:** Sprint 0 demo ready: review fixes merged (ae15220), full suite 3545 passed with 1 timeout that passed alone. Waiting for the user's live check on fileeater.
- **2026-12-01:** Sprint 1 built (c24d95c on agent/interactive): ask action + question card, pause / take control / hand back, stuck asks instead of failing, remember-for-this-site facts, 3-column run layout (summary left, live screen centre, steps + conversation right). 10 new tests. Screenshots in Desktop/new/reports/sprint1. Merging into the prototype branch with the Sprint 0 fixes; Take control will be offered on every run (it was Salesforce-only).
- **2026-12-01:** Sprint 1 merged (f7b789a) with Take control on every run incl. the demo store (bf5b553). Full suite 3556 passed, 0 failed. App restarted; waiting for the user's live check.
- **2026-12-01:** User tested Sprints 0 and 1: working. Pushed f7f955b. Issue seen: one run ended Unconfirmed and another got confused after the form and file were submitted, because the pass check depended on guessing the confirmation wording. Sprint 2 now also delivers definite verdicts. Sprint 2 started on agent/sprint2-any-goal (worktree tb-sprint2).
- **2026-12-02:** Diagnosed run 1d67c749 (sabjimitra.com, New test page): the site needs a phone OTP before prices and cart; the AI first used English button names on a Hindi site (correctly rejected 3 times); then one malformed check (text in the wrong field) crashed the whole run with a technical error. Three pipeline fixes added to Sprint 2 and started on fix/pipeline-otp-crash (worktree tb-pipeline-fix).
- **2026-12-02:** Sprint 2 merged (40ffae1) with the pipeline fixes (5b8c53c) after three Opus review rounds. Reviews closed false passes: navigating straight to the result page, passing while an error showed, checks already true before submit, weaker saved assertions; OTP detection narrowed to one sign-in form and to steps after the sign-in step. Live: saucedemo and qa-practice select page Passed (after the person confirmed the result); fileeater stopped at its sign-in page. Full suite 3618 passed; 2 load timeouts passed when re-run alone. Status: demo ready, waiting for the user to test.
- **2026-12-02:** User tested Sprint 2: working. Pushed; Sprint 2 done. Sprint 2b started on agent/sprint2b (worktree tb-sprint2b): replay without AI, fileeater verdict, role-less custom dropdowns.
- **2026-12-02:** Sprint 2b review held the merge (password leak through the show-password toggle; the person's clicks saved by position); fixes in progress. User decision: fileeater uses the sign-in hand-off in the demo (no test login). User asked to keep going sprint after sprint; Sprint 3 started in parallel on agent/sprint3-scorecard (worktree tb-sprint3).
- **2026-12-02:** Sprint 2b merged (69e7c4e) after four review rounds (password leaks through show-password toggles closed; the person's clicks and Tab typing get unique addresses; exact option matching). Known gap: a show-password toggle that moves the box to a new parent with no name or id, clicked before typing, can still leak. Full suite 3658 passed, 1 known load timeout (lookupLive). INCIDENT: restarting the app killed the user's live run on sabjimitra.com right after it clicked "Confirm order · ₹336" on a real store; the submit guard did not cover order/pay buttons. Urgent purchase guard started on fix/purchase-guard (worktree tb-purchase-guard). Sprint 3 scorecard reviewed; re-record waits for the purchase guard merge.
- **2026-12-02:** User: sabjimitra.com is their own development site (no real money); full E2E incl. orders wanted. The purchase guard gets a per-project admin switch "Test site: orders and payments here are not real". User reported the agent does not reach a good end result; Sprint 3a "End result works" added before Sprint 4 and started with an Opus design pass.
- **2026-12-02:** Purchase guard merged (92e9e75) after two review rounds: the agent never places an order or payment on its own; per-project Test site switch (admin, saved exact host, in memory until migration 20261203120000 is applied). Known gaps (safe or rare): "1 item ₹336 →" style last buttons without a total word, totals >6 levels up; false stops on library fines totals, Salesforce "Amount" highlights (matters for Sprint 5), "Checkout (3 items)". Full suite 3730 passed.
- **2026-12-03:** Sprint 4 planning started alongside Sprint 3a reviews (docs only, .factory/sprint4/prd.md by the Product Lead). Code for Sprint 4 waits for the 3a merge because both change loop.ts.
- **2026-12-03:** Sprint 4 PRD approved by the user (Foreman may run both live scorecard runs). Architecture approved by the Product Lead after 4 doc edits: 3 slices (strict answer + effort + one chooser; narrower view; action cache). Building waits for the 3a merge and the scorecard merge (+ P2a purchase-guard check, 3a twins on the bench, baseline).

- **2026-12-03:** Sprint 3a closed by the user.
  - Live results, with no false pass anywhere:
    - saucedemo: 6 passed (s3, s4, s6, s7, s8, s9) and 1 stuck that was fixed; replays 2/2.
    - qa-practice: 4/5 on fa64a49, then qp16 passed on fe169df; replays 2/2.
    - sabjimitra: 1/1 passed (order ₹368, heading "ऑर्डर मिल गया!"). The user typed the OTP, and the user cancels the test order.
  - Fixes from the live runs:
    - shared-name nth hint
    - bracket labels
    - radio guard
    - radio group done
    - SKILL plan wording
    - roleless dropdown redirect and pick feedback
    - invalid replies kept out of the stuck count
    - keep confirmation open
  - Safety bug found on sabjimitra: the agent filled seeded test data into an OTP login and pressed "Send OTP". The site rejected the number, so no SMS was sent. Fix in progress before Sprint 4.
  - Backlog:
    - Hindi label "पिनकोड" not matched to the goal's "PIN code"
    - the OTP typed into the answer box is stored in the action log
    - saucedemo.com → www redirect
    - Open Menu waste
    - "Expected" text in the report
    - repeated "Planned" lines

## Agentic website discovery (from the 2026-12-04 handoff PRD)
User choices (2026-12-04):
- the fixture is a local, realistic site with sign-in and real store features;
- the held-out site is a second local site that I build;
- the map shows in the Agentic panel;
- the model is azure:main only, and the GPT-4.1-mini comparison waits.

- **D1 · Map an unfamiliar site.**
  - Demo: give only a URL. The map grows through:
    - a nested page;
    - a menu-only page;
    - a same-URL wizard.
  - Click an entry to see its evidence.
  - Score:
    - screens and transitions found / expected;
    - duplicate entries;
    - unsupported entries.
  - The baseline is the current discovery on the same build. Held-out: Northwind Library.
- **D2 · Explore forms and resume.** Conditional field, validation, pause at a missing prerequisite, then resume. Map-linked case suggestions, coupons included.
- **D3 · Execute and report.** Run 2 generated cases in the background, with screenshots and video, then replay them with no AI. Broken twin, 0 false passes, 0 model calls on replay.

Status 2026-12-04:
- D1 started on branch discovery/sprint1, worktree ../wt-disc-s1.
  - Spec: .factory/discovery-s1/fixture-spec.md.
- Running:
  - Developer (Sonnet) building the Greenleaf Grocer fixture and the Northwind Library held-out site, with expected-map.json for each;
  - Opus tracing the current discovery code.
- Sprint 4 finishing moved to its own session.
