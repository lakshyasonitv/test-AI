# Open tasks

## Lottery + Flipkart generic fix batch (2026-12-21, before cost options 1/2)

- [x] Flipkart 9 fixes built (search box, word-bounded phone/city, long names, ask clip, role-less click, stale plan, replay offer status, Screen reached)
- [x] Explore reader on synthetic shadow DOM + explore final run status (2026-12-21; runStore artifactsAvailable change reverted)
- [x] Review Flipkart diff + independent site-specific review (2026-12-21, scratchpad/fkreview)
- [ ] EXPLORE_DEEP_DOM default ON
- [ ] Made-up data only for required fields of form goals (rework Flipkart fix #3); numeric boxes never get text
- [x] Filter goals: done-guard + fail before throw + count n:0 proof (builder B)
- [ ] Typed corrections: type/enter/put, VALUE into LABEL, labelParts match
- [ ] isInteractable: disabled check
- [x] Explore empty first screen -> no_progress (builder B)
- [x] testData.ts notes 0x08 corruption (A1)
- [ ] Full suite, re-record cassettes, restart :3001, live Lottery/Flipkart/Amazon reruns
- [ ] Small fix round: guards navigationRole combobox, combobox label name, memoise text(), hollowPassGuards test, deep-off tests explicit
- [ ] Then cost options 1 (cache order + cachedTokens) and 2 (dialog-only view, default ON)
- [ ] User decisions pending: leftover cases f4e58167 and a24faffb-f185-41e8-b94a-ad08447177b4; 6 LMS cases with plain passwords; second dev server on :3016

## Saved persona logins (SAVED_PERSONAS_ENABLED, D-103)

- [x] Seal one login per persona in the project's secrets; fill replay persona slots from them, unattended too.
- [x] Suite "Run as" per case, blocked when the login is missing; persona lanes in parallel.
- [x] React screens: Persona logins on the Test login card, Run-as picker on the suite page.
- [ ] Apply `20261218120000_suite_cases_run_as.sql` when the user approves a database change.
- [ ] Run a Run-as suite against a real Salesforce org with two personas (TD-229 a).
- [ ] Hide the Run-as picker on cases with their own in-test personas (TD-229 f).
- [x] Salesforce personas sign in through an org connection; default Admin persona; in-test Salesforce personas on replay (D-105, 2026-12-23, uncommitted).
- [ ] USER: connect two users of one org, sign each persona in with Salesforce on the Test login card, set Run-as, run the suite (TD-229 a, h).
- [ ] Click-test the "Sign in with Salesforce" button in a browser (TD-229 i).
- [ ] Suite default persona + bulk "Run selected as" (option A); assign a persona at case creation (option B).

- [x] Prevent repeat scrolling without progress and verify recovery on a nested Calendar fixture (TD-225).
- [x] Confirm where the live LMS reminder run stops after operator sign-in. It reached the form and asked for help.
- [x] Bind the requested title and verify the exact Calendar record in Chromium and generated replay (TD-226).
- [x] Verify the exact title in the live LMS retry on port 3011 after sign-in and assisted date selection.

## Saved-map tests and explore robustness (2026-12-18, release branch)

- [x] Saved-map planner drops unsupported scenarios (1221d6d)
- [x] Explore records role-less clickables + allows editor openers, two flags (771eeca)
- [x] Saved-map IR stops at second miss at same page+step; rejected plan replies saved; error tip by kind (748fc31)
- [x] Explore recovery closes a pop-up by clicking its backdrop (8555336)
- [ ] User re-explores LMS with EXPLORE_RECOVERY_ENABLED, EXPLORE_GENERIC_CLICKABLES, EXPLORE_OPENERS on; check /calendar cells + Add Reminder; rerun saved-map reminder test
- [ ] Item 2: live re-ground of a control the map lacks (one page, saved login) — recommended next
- [ ] Stronger outcome checks in suggested cases (not just "see heading")
- [ ] Goal-run rollback to the last good step
- [ ] Item 6 relative dates; item 3 numbered request sentences; icon-only button naming; one-screen map refresh; LMS-style bench case
- [ ] Azure: same 3 explore flags for the deployed app

## Saved-case replay and site map generation

- [x] Add an exact button instruction for stuck goal runs and cover dialog targeting, duplicate names, and destructive refusals in Chromium.

- [x] Reproduce Agentic replay launching without credentials after a reload and implement the missing prompt.
- [ ] Confirm the affected Azure request path if a failing run ID is available.
- [x] Add opt-in encrypted project account reuse to ordinary case and suite replay. Verify successful login, a changed project origin, and a cross-origin login redirect locally.
- [ ] Verify encrypted LMS login reuse after a deployed worker restart when the user requests deployment testing.
- [x] Exercise an encrypted account and OTP together through the real replay API and Chromium with synthetic credentials.
- [x] Offer saved project maps in New test and bypass live discovery when selected. Use confirmed documents and selected Jira stories as requirements.
- [x] Generate and review a fresh multi-step protected LMS case from its saved map.
- [x] Execute the reviewed read-only case from the signed-in LMS map after the user supplies their test login.
- [ ] Live save and replay deferred at the user's request. Local fixtures cover encrypted replay and OTP.

## Plan D: test-drive and repair (D-99..D-102, 2026-12-07; Fail-First consolidated 2026-12-17)

- [x] Phase 1–4 built, safety-guarded, and consolidated under single `TRIAL_RUN_ENABLED` flag (default off) in Fail-First mode (`feat/test-drive`).
- [x] Test-drive false break (no wait for page/pop-up) fixed; screenshot at break (`12-trial-break.png`) added.
- [x] Phase 4: Blocked / Incomplete results in the report (robot-check pages by page shape, not words).
- [ ] Phase 5: measure in local / live runs on 5-6 sites (`TRIAL_RUN_ENABLED=true`).

## Harness round (2026-12-13)
- [x] Case-quality score in bench (--cases): built, reviewed, Greenleaf baseline 5/12 (2026-12-14, uncommitted)
- [x] Northwind held-out baseline: 2 of 12 (2026-12-14)
- [ ] Bench: confirm a catch by a second run (timeouts count as caught today); sweep takes 46 min
- [ ] Fix the 4 false alarms on the Deliver-to-a-different-person tick box cases
- [x] F11 (AGENT_GOAL_CLICKS) and F12 (AGENT_GOAL_LITERALS): built, reviewed, 59 tests (2026-12-14, uncommitted)
- [x] Round 1 committed + cassettes re-recorded, flags off (2026-12-14; not pushed)
- [ ] Round 2 built + reviewed (Greenleaf 9/12, 0 false alarms); final sweeps running; commit (ask)
- [ ] REPLAY_FAIL_ON_SERVER_ERROR built + run for real (2026-12-14, uncommitted)
- [ ] testPlan.ts still restates the old setup rule (~316-323); generator locate() heading fallback passes on any same-word text; explorer should record the cart after a setup move
- [ ] Prompt + site map test plan (optional prompt, map slice, typed-value needs, UI box): built + reviewed 2026-12-14, uncommitted; not yet run on a real model
- [ ] EXPLORE_DEEP_DOM (shadow DOM facts; frames recorded as blocked): built + reviewed 2026-12-14, uncommitted
- [ ] Reach round: script buttons and New/Edit in explore on a test site, portals, virtual lists, pagination, iframes, shadow DOM in facts
- [ ] Oracles: before/after diff checks (row added by this run), judged by the new score
- [ ] Prompt + site map -> test cases -> run: design agreed with the user, then build on testPlan.ts
- [ ] Screen identity: fragment compare for volatile regions; coverage view of saved tests on the map

## Agentic sprints to finish (user plan 2026-12-11; no live testing until all are done)
- [x] User answers on the site map (goal box; explore+approve; both; code picks login), 2026-12-11
- [x] Sprint 4 Track A (site map hint, AGENT_SITE_MAP): Opus review fixed, committed 2026-12-12 on Lakshya/agentic
- [x] Sprint 4 Track B (4 off flags): reviewed, fixed, committed + pushed d6c1ef7, 2026-12-12
- [ ] Map: 'Test this screen' from SiteMapGraph (skipped in Track A); goal runs adding screens with approval (Sprint 8)
- [ ] Sprint 3: code merged (6a1ab1b); cassette re-record moves to the final testing round
- [x] Sprint 4: the agent reads the site map in goal runs (cf75b9e) + smarter turns (d6c1ef7), 2026-12-12
- [x] Sprint 8 items 1-2 (honest suggestions, alert_contains), two Opus reviews, committed 2026-12-12
- [x] TD-219 fixed (in-flight fetch/XHR wait), pushed 2f17aef, 2026-12-12
- [x] Sprint 8 items 3-5 (alert cases, EXPLORE_TEST_PLAN, EXPLORE_TEST_SITE_REMOVE), reviewed + fixed, pushed 2f17aef + bfc8415, 2026-12-12
- [x] Sprint 7 slices 1-5 (after-run module, REPLAY_SALESFORCE_CHECKS, run attention UI, route proof), pushed 9073ab2 + bfc8415, 2026-12-12
- [x] Sprint 9 slices 1-4 (SAVED_TEST_HEAL: heal core, model pick, routes, HealReview UI), pushed 2f17aef + bfc8415, 2026-12-12
- [ ] User to confirm the Sprint 7/9 defaults in sprints.md (REPLAY_SALESFORCE_CHECKS; heal from a button only; Garvit's heal paths reused - tell Garvit)
- [ ] TD-221 (authoring cleanup deletes visited-not-created children; project cleanup_enabled unread there) and TD-222 (test-site switch now also allows deletes; per-project delete consent)
- [ ] Delete kept branches (sprint4/flagged, sprint4/merge, sprint4/slice1-3, worktree-agent-afdfa7adaefb3ba15), scratch worktrees head-wt/today-wt, scripts/tmp (user's go)
- [ ] Update the sprints.md board (stale since 2026-12-03)
- [ ] Final full testing round (live runs, cassette re-record) — started 2026-12-12: goal run, explore, AI plan, heal tested live; findings TD-223
- [x] TD-223 fix batch (F15, F7, F6, F5, F4, F8, F9 + tenancy rows): committed 6f24d27, pushed 2026-12-12
- [ ] Salesforce replay test (REPLAY_SALESFORCE_CHECKS): user must reconnect an org (stored connections sealed with other machines' keys)
- [ ] User decision: F11 (goal run cannot click a script 'Save' button outside a form) and F12 (goal's literal value ignored)
- [ ] TD-223 still open: F1 proof list lacks cart row text, F2 report 'expected' wording, F10 junk stuck-question cases in merged maps, F13 plan steps never tick, F14 'Nothing failed' on failed replay — fixed, reviewed, confirmed live 2026-12-12 (uncommitted)

## New laptop setup (2026-12-08)
- [x] Clone, bundle branches, npm ci, Playwright browsers (manual download), web:build, Claude config, Obsidian link
- [x] New LLM key + Salesforce connections file in ~/.testbench-secrets
- [x] Database caught up (0910 batch minus the user_id FK migration, 1007, the four Dec migrations); agent-settings route 200, 2026-12-08
- [ ] Reconnect Salesforce orgs; re-enter sealed test-account secrets
- [ ] Fix paths in Desktop/new/.claude/start-*.cmd (old testbench layout)
- [ ] Re-run the 4 timed-out test files, then G5 acceptance
- [x] Explore: dismiss covering pop-ups, backtrack when stuck, ask the person (discovery/explore-backtrack, uncommitted), 2026-12-09
- [x] Live re-run learnvibes: complete, 51 moves, 0 stuck (run 46f92d2c), 2026-12-09
- [ ] Commit discovery/explore-backtrack (waits on the user)
- [x] Site-map display redesign: researched, prototyped (artifact "Interactive site map"), built behind SITE_MAP_GRAPH_ENABLED on Lakshya/agentic, 2026-12-09
- [x] Commit the site map work on Lakshya/agentic (a802751), 2026-12-09
- [x] Pushed Lakshya/agentic to origin (a802751), 2026-12-09
- [x] React app only, step 1 (REACT_UI_ONLY, / -> /app/, classic at /classic/, Pro warnings panel ported), 2026-12-09, committed + pushed 1de292a
- [ ] React app only, step 2: delete the classic UI + its app.js tests, rewrite CLAUDE.md rules 3/4 (after teammates agree)
- [x] B1: Greenleaf map -> 9 saved cases -> replay 6/2/1; standalone spec passes under plain Playwright, 2026-12-09
- [x] B2: broken Greenleaf, 5 of 6 breakages caught (order failure missed), 2026-12-09
- [x] Fix reveal cases (steps on mid-item reveal states) and heading-role expectations, 2026-12-09, uncommitted
- [x] Fix false sign-in wall on demoblaze (atWall settles and re-checks), 2026-12-09, uncommitted
- [x] Script links clicked, sign-in pop-ups skipped, hidden-link reload, pop-up forms read, alerts as messages, plan need -> card question, 2026-12-09, uncommitted
- [x] Independent Opus review of the explore fixes, 2026-12-09
- [x] Rework per review with src/agent edits (sign-in recheck in loop.ts, plan need, item-start reload, dialog fields separate, alerts not cases), 2026-12-09, uncommitted
- [ ] Live re-score explore-greenleaf (13/13) and explore-northwind after the rework
- [x] Re-record the 27 bench cassettes once (npm run bench -- --live --record, ~170-200 model calls); user approved 2026-12-12, run after the TD-223 fix round lands. Must run with agent flags off (AGENT_STRICT_ANSWER, AGENT_TURN_EFFORT, AGENT_NARROW_VIEW, AGENT_ACTION_CACHE, EXPLORE_TEST_SITE_REMOVE = false on the command line): the fingerprint includes them and .env has them on. Done 2026-12-12 (#2, 91b972615712691c, bench.test 37/37).
- [ ] demoblaze: fresh run, user answers the Credit card question within 10 min of the run ending; confirm Purchase + thank-you recorded (6c8b5d7e reached the single card question; the answer hit a reaped session)
- [x] demoblaze checkout reached with a user-typed card (run d7a3c9bc), 2026-12-09
- [x] Run-screen layout rework (2026-12-09): two columns live browser+steps | live map, cases below, details folded (tabs version rejected by the user); final screenshots at 800/1440 still to show
- [ ] Seeded "Explore again" runs: canonicalise routes and de-template the seed map (review finding 6)
- [ ] Late JS redirect after a link/control item is still lost (review finding 10)
- [ ] Map granularity (implemented + reviewed, must-fixes in progress; verify live): one move per click (split bundled moves, keep pop-ups/thank-you as states); draw same-screen states as branches; "/" = "/index.html"; template grouping must not merge sibling pages whose paths differ by a word (qa-practice like_a_button/disabled); qa-practice sidebar toggles refused as leaving the workspace; stuck question shown as "Failed to fetch"
- [x] (2026-12-09) UX: explore inputs box stays shown after the recording session is reaped (10 min idle after a run ends, 30 min hard cap); answers get a silent 404. Show "session closed, start again" or keep the session alive while inputs are pending
- [ ] UX: the 'sign in' message flashes before atWall's re-check clears it (loop.ts reports first)
- [ ] Name box read as 'Total:' on demoblaze (label points at the wrong input): consider the nearest label over labels[0]
- [ ] Re-run demoblaze, then qa-practice.com, then parabank (no sign-in); judge with scripts/exploreReport.ts
- [ ] Re-run B1/B2 on a fresh Greenleaf explore: reveal cases pass, order-failure case fails
- [ ] Suite Run all never asks for a case's secret input (Valid coupon blocked)
- [ ] Explore cases add unneeded setup (add Oranges to cart first) and hard-wire the map's host:port
- [ ] A hand sign-in during an explore is saved with every click made while waiting (demoblaze: ~75 steps); trim it to the real sign-in
- [ ] Ask the user: move the settle-before-signedOut fix into src/agent/loop.ts (other skills hit the same false wall)
- [ ] Decide whether to commit scripts/exploreReport.ts; delete scripts/tmp (now also listCases.ts, liveSuggest.ts, irTry.ts, dlg.ts)
- [x] (2026-12-09) qa-practice run b22c55ef passed the Password field page (24 screens, budget_turns)
- [x] (2026-12-09) Opus review of the case-quality fixes: all 14 findings fixed; full suite run
- [ ] User testing demoblaze + qa-practice themselves (fresh runs need the restarted server)
- [ ] generalAgent on current code: 48 pass, 2 time out at 240 s (custom dropdown fixture b; shared-name hint fixture c), 3 not run; HEAD and 9 Dec snapshot were 53/53. Re-run alone with more free memory
- [ ] Prove one checkout journey live: demoblaze explore with a person typing a test card, then replay the journey case; replay the 6 qa-practice journeys
- [ ] Agent runs with sign-in on (D-92, pushed ded7a17): live signed-in local run with the user, then Azure checklist (docs/guides/LIVE_RECORDER_HANDOFF.md: one replica or sticky sessions, memory, runs/ storage, migrations) and the first Docker build on GitHub
- [ ] Second-account check: a tester from another org is refused a live recording and its /runs files (route-tested only)
- [ ] Why an explore's Cart load once ended on a page with no address (TD-218, not reproduced)
- [ ] Run page after a server restart: says 'Lost contact, retrying' forever for a run that no longer exists; say it ended
- [ ] Status report doc: update when the numbers change (https://claude.ai/artifact/MEFpPaPTrKa364hQpeJ6tV)
- [ ] Cassette re-record for bench (ask first, ~170-200 calls) - only AFTER the agent quick wins settle
- [x] (2026-12-09) Agent quick wins 1-4: one click/submit verdict, same-screen forms finish, refused-only forms skipped, repeat guard
- [ ] Agent review #5 counters reset by supplyInputs; #6 icon-glyph name drift; call-based budget; bench measuring exploration; per-skill cassette fingerprint
- [ ] Remove scratchpad worktrees head-wt / today-wt (git worktree remove)
- [ ] Add a TECH_DEBT entry for the Bootstrap modal scope bug (fixed) and the 'Filled X from a supplied input' prose link
- [ ] Fresh demoblaze run: setup no longer holds the checkout (countsGrew)
- [ ] Submit cases: store a structural marker for supplied-input fills instead of parsing the action line
- [x] (2026-12-09) demoblaze field names merged with nearby labels: single-label facts + durable css for multi-label fields
- [ ] Non-explore runs: timer restarts at 0:00 after reload (no start time in state)
- [ ] Site model keeps the dashboard twice (greeting changes with the time of day), so Home is drawn twice

## Agentic discovery regression (2026-12-04, discovery/sprint1, wt-disc-s1)
- [x] Fixes 1 and 2 (7ec49f5, ba252ab), tick state in the tree (599c81f), need blocks only its branch (de0708d), 2026-12-04
- [x] Greenleaf demo reached Confirmation with exactly 1 order (run 6, e35e8b7), 2026-12-04
- [x] Card branch hold: continue/final held once while choices are untried (610fab4), 2026-12-05; confirmed live in runs 7 and 8
- [x] {{phone}} run token: already resolved at replay (liveExtend.ts:154), 2026-12-05
- [x] Northwind held-out baseline: 13/14 screens, sameUrl 3/4, 11/16 transitions (after the scorer fix 7be7f06), 2026-12-05
- [x] Transitions 15/18 on Greenleaf (5a92a35 link edges + Back items; e759d16 blocked label), 2026-12-05
- [x] Sign-in submit selector scoped to its form, report wording, stuck items in coverage, blocked-case steps, shape grouping for control-less record pages (1400fc6..7ddc0ba), 2026-12-05
- [x] Greenleaf + Northwind re-run on 7ddc0ba: Greenleaf 13/13, 15/18, 0 dup, GL-1004, card branch missed; Northwind 13/14, 13/16, 23 calls, 2026-12-05
- [x] Card branch recorded by code when a tick reveals a secret box (15bf4f5, 461d334); sprint1 at bffa1ec, 2026-12-05
- [x] Greenleaf run 10 on bffa1ec: card branch recorded by code, exactly GL-1005, 13/13, 15/18, 13 calls, 2026-12-05
- [x] Northwind re-run on bffa1ec: 13/14, 13/16, 11 calls / 21k (was 23 / 46k), time-slot form 5 turns, 2026-12-05
- [ ] Known limit, not fixing: thin sibling record pages (h1 + p only) are not grouped
- [ ] Flaky tests/exploreCases.test.ts (Worker exited unexpectedly; passes alone)
- [x] Northwind re-run on 7be7f06: 13/14 screens, 13/16 transitions (every edge reachable without the library card), 15 calls, 30k tokens, 2026-12-05
- [x] A repeated need ends the item (a0613c0)
- [x] Coverage card lists stuck items (c275953), 2026-12-05
- [x] Conditional reveal works (599c81f tick state)
- [x] Malformed multi-step replies handled (bffa1ec), 2026-12-05
- [x] "Needs you: sign in" flash: verified gone live (signingIn() in the poll), 2026-12-05
- [x] Phase-2 resume works (c892099 guard, a47bb5b branch goal): GL-1008 by Test card, exactly one order, 2026-12-05
- [x] Poll redaction (22f5190), 2026-12-05
- [x] Northwind expected-map check, 2026-12-05: the extra screen is s11 "Page not found" (/catalogue/arts/colour-theory), a real broken link on the fixture. expected-map.json is held-out ground truth and stays unchanged.
- [x] Broken-link pages (HTTP 4xx/5xx) in explore: 0429009, live-checked on Northwind (s11 = 404, listed as broken), 2026-12-05
- [x] Intake turn-1 'Next before filling': gone, both intake cassettes start with a fill plan, 2026-12-05
- [x] Token tuning: dropped for now (Greenleaf 10 calls/23k, ~1.4Â¢ a run), 2026-12-05
- [x] Double settlePage per explore turn: b458857 + be80592; Greenleaf 148 s (was 208â€“251 s), 2026-12-05
- [x] Cassettes re-recorded on be80592 and committed (6401d8e, offline 81/81), 2026-12-05
- [x] Malformed plan replies (479952b): Northwind back to 13/14, 13/16 live, 2026-12-05
- [x] Harness research (Fable) done: reports/Agentic harness design and optimization.md, 2026-12-06
- [ ] Factory harness-r4 (.factory/harness-r4 in wt-disc-s1): PRD approved, architecture approved after 2 rounds (2026-12-06). Build slices 1-7 in order (each developer + G1-G3) â†’ slice 8 test phase (T0 build gate, T1 baseline at S3, T2 I6 go/no-go, T3 audit, T4 re-record, T5 after + compare) â†’ G4/G5 â†’ report. Slice 1 APPROVED at 344a396 (3 rounds), sprint1 fast-forwarded. Slices 2-7 + G4 preview running as workflow harness-r4-build (wf_21defb9d-da4).
- [ ] Site model + nightly (user goal 2026-12-07): stored per-project site map â†’ test cases + scripts â†’ nightly runs with no typed credentials. Design agreed. Phases 1-3 are being built via lsfactory (14 slices, workflow wf_9ac7fc2a-a34, wt-case-lib on discovery/case-library, base 344a396). The nightly trigger (phase 4) is deferred and the SMS code field is dropped.
- [ ] Idea, not approved: an observed line telling the general skill's model when every success check became true after its own action (basket overshoot 2/5 recently)
- [x] Bench refuses to save a recording from a run that never reached the model: worthRecording() in src/bench/run.ts (dfd6589), 2026-12-05
- [x] Long-standing bench misses as general fixes: intake-reworded (stuck before attach), roleless (asks for the state picker), basket-dead (dead button judged inconclusive, should be failed) â€” fixed 2026-12-05 (9537c28, 0a1ad7f, e24070f, c4c7f81, 070f3e4); live 3x: each 3/3
- [ ] Resume Sprint 4 (sprint4/merge at 390adde)

## New laptop setup (2026-12-08)
- [x] Clone, bundle branches, npm ci, Playwright browsers (manual download), web:build, Claude config, Obsidian link
- [x] New LLM key + Salesforce connections file in ~/.testbench-secrets
- [x] Database caught up (0910 batch minus the user_id FK migration, 1007, the four Dec migrations); agent-settings route 200, 2026-12-08
- [ ] Reconnect Salesforce orgs; re-enter sealed test-account secrets
- [ ] Fix paths in Desktop/new/.claude/start-*.cmd (old testbench layout)
- [ ] Re-run the 4 timed-out test files, then G5 acceptance
- [x] Explore: dismiss covering pop-ups, backtrack when stuck, ask the person (discovery/explore-backtrack, uncommitted), 2026-12-09
- [x] Live re-run learnvibes: complete, 51 moves, 0 stuck (run 46f92d2c), 2026-12-09
- [ ] Commit discovery/explore-backtrack (waits on the user)
- [x] Site-map display redesign: researched, prototyped (artifact "Interactive site map"), built behind SITE_MAP_GRAPH_ENABLED on Lakshya/agentic, 2026-12-09
- [x] Commit the site map work on Lakshya/agentic (a802751), 2026-12-09
- [x] Pushed Lakshya/agentic to origin (a802751), 2026-12-09
- [x] React app only, step 1 (REACT_UI_ONLY, / -> /app/, classic at /classic/, Pro warnings panel ported), 2026-12-09, uncommitted
- [ ] React app only, step 2: delete the classic UI + its app.js tests, rewrite CLAUDE.md rules 3/4 (after teammates agree)
- [ ] Site model keeps the dashboard twice (greeting changes with the time of day), so Home is drawn twice

## Agentic sprints (2026-12-02, see sprints.md)
- [ ] NOW: purchase guard (never place a real order or payment; ask the person) â€” review, merge
- [x] Sprint 3a via lsfactory: PRD â†’ user yes â†’ architect â†’ slices â†’ gates G1â€“G5 â†’ merge â†’ show
- [ ] Sprint 3 scorecard: rebase on the guard, re-record cassettes, merge, show
- [ ] User to confirm whether a real â‚¹336 sabjimitra order was placed
- [ ] Push Sprint 2b after the user tests it
- [ ] Known gap: show-password toggle that moves the box to a new parent with no name/id, clicked before typing
- [ ] Decisions waiting: apply project_signin + project_map migrations (show SQL first); "blocked not failed" for all replays
- [x] Sprint 2 done and pushed (d9831d4), 2026-12-02
- [x] Sprint 2b merged locally (69e7c4e), 2026-12-02

## Live trial -> saved test (2026-12-01, `prototype/recorder-browser-worker`, D-86)

- [x] Trial reports its actions; session saves them as recorder steps; `{{uid}}` upload names; replayGaps.
- [x] Save route allows a passed, gap-free trial (`trialSaveRefusal`); real-browser replay test with no model.
- [x] Committed and pushed (`6186c5c`).
- [x] A replayable sign-in for a saved Salesforce trial: project-bound org connection (D-87), local commits.
- [ ] USER: apply `supabase/migrations/20261201120000_project_signin.sql` (not applied; needs your go).
- [ ] Live: bind the real org on the project page, run + save a trial from the Lightning URL, replay it (Case page
      and `/api/replay/unattended`).
- [ ] Next sign-in kinds: credentials form + TOTP add-on, saved session (secrets sealed, rule 5); TD-205 rest.
- [ ] A scheduler that calls `/api/replay/unattended`, and a "needs attention" view (TD-213); TD-214 edge cases.
- [ ] Scroll/reveal step (TD-204), download comparison (TD-206), sha256 check at replay (TD-207).
- [ ] Assets off local disk; clean up trial PDFs that were never saved (TD-208).
- [ ] Live Salesforce rerun of the trial with a final report, still unproven.
*Last updated: 2026-11-19 (the `## Now` section). The topic sections below were last reviewed 2026-11-06
and may be stale.*

## Now
- [x] (2026-12-19) Reviewed + verified the 4-flag default-ON + GOAL_REPLAY_OFFER batch (suite, cassettes, browser check). Waiting: user OK to commit.
- [ ] (2026-12-19) Show goal-run token count on the agentic run page (TrialState.tokens is counted, not shown).
- [ ] (2026-12-19) Production: keep server logs (Log Analytics); a push to main restarts the app and kills running runs; make CI a merge gate (TD-20); apply main's saved-personas migration.

- [ ] USER: give Manager credentials for LearnVibes; then write the Manager-role cases.
- [ ] USER: decide on case `621fc78e`: it stores a literal admin email/password in its steps (rule 5).
- Standing: keep `local/run-creds-from-env` local and never push it. Real submissions on LearnVibes need the
  user's OK each time.

## File upload phase (2026-11-30, `codex/recorder-dashboard-fix`)

- [x] Recorder detects a file input and accepts raw bytes through Testbench.
- [x] Additive upload IR, editable sentence, live replay, generated Playwright and Chromium proof.
- [x] Hidden/custom chooser interception, multi-file steps, drag/drop mode and iframe chooser paths.
- [ ] Persist assets in private project-scoped object storage and restore them on every runner.
- [ ] Project Test Files UI: list, replace, delete, retention, orphan cleanup and malware scan.
- [ ] Directory policy, generated-file uploads and cross-origin iframe drop zones.
- [ ] Layered upload evidence: attached, transmitted, accepted, listed and persisted after reload.
- [x] Remove the React badge beside the Testbench logo and include it with this UI delivery.
- [x] Commit and push the completed local upload slice to the feature branch.

*Last updated: 2026-11-30.*

## "Browse Jira" (D-95, 2026-12-01)

- [x] Built and tested on `pro/salesforce-org-context` (uncommitted).
- [ ] USER: say "commit" / "push"; merging to main deploys. Then `JIRA_BROWSE_ENABLED=true` to switch it on.
- [ ] One real check against a real Jira project.

*Last updated: 2026-11-17.*

## "Create Jira bug" (D-94, 2026-11-17)

- [x] Built and tested on `pro/salesforce-org-context` (uncommitted).
- [ ] USER: say "commit" / "push" (branch `pro/salesforce-org-context`).
- [ ] USER: in the Atlassian console add `write:jira-work` to the app; then set `JIRA_BUGS_ENABLED=true`.
- [ ] One real check against a real Jira project (Phase 1 sign-in has never been run live either).
- [ ] Later (TD-223): person fields (needs `read:jira-user`), keep the filed-bug record in the database.

## Landing page on Hostinger (D-76, 2026-11-06)

- [x] Landing page moved to `landing/`, linked both ways, tested, documented (`landing/README.md`). Not committed.
- [ ] USER: say "commit" (branch `redesign/app-ui`); then PR into main. Merging deploys to Azure.
- [ ] USER: upload `landing/` contents to Hostinger `public_html`, turn on SSL + Force HTTPS.
- [ ] USER: once deployed, `az containerapp update -n testbench -g testbench-rg --set-env-vars LANDING_URL=https://<domain>/`.
- [ ] Optional: `app.<domain>` custom domain for the app (steps in `landing/README.md`). If done, update the landing
      links, `.htaccess`, and the Salesforce/Jira/Supabase callback URLs together.

## Branch clean-up (user, 2026-11-04)

- [x] PR #16: main got `cleanup/production-ready`'s last commit (`647d41a`, D-75 docs added). Merged `6a57d1d`.
- [x] Branch `archive` created at `6a57d1d`.
- [x] ~~Tag `archive-2026-11-04`~~ â€” dropped (user, 2026-11-04): the `archive` branch is protected in GitHub instead.
- [ ] USER: protect `archive` (Settings â†’ Branches â†’ classic rule `archive`, "Lock branch"). Confirm once done.
- [x] PR #17 merged (`c41ccdf`): old documents off main; references read `archive:<path>`.
- [x] Dead-code scan run; one dead chain (orgForRun + fetchRunOrgIds) removed with the user's OK (PR after #17).
- [x] `cleanup/production-ready` retired (not deleted); main contains its latest commit (`647d41a`). Do not work on it.
- [x] PR #18 merged (`16cae6c`): dead chain removed. PR #19 merged (`aafa6f4`): docs say "protected branch", no tag.
- [x] TD-185 (spec ended by a run folder deleted mid-scan) fixed in PR #20 (`10381ba`), with a race test.
- [x] PR #21 (brain) merged (`1c170f2`). TD-186 (History 500 when a run folder is deleted mid-listing) fixed
      in its own PR after #21, with a race test (user OK'd open + merge once green).

## Pro story -> request (PRO_STORY_PROMPT, TD-184, D-74)

- [x] Committed + pushed `b190506` (2026-11-03, user approved). In main via PR #15.
- [ ] Turn on in Azure after merge+deploy: `PRO_STORY_PROMPT=true` (needs `SPEC_INTAKE_ENABLED=true`).
- [ ] One real Pro run with an empty prompt box; check 01-plan.json follows the story â€” ask first (costs AI).

## Pro on Salesforce (TD-183, branch `pro/salesforce-org-context`)

- [x] main merged in, renumbered TD-183/TD-184/D-74; merged into main as PR #15 (2026-11-04).
- [ ] One real Pro run on the org to confirm (costs one Azure case-generation call) â€” ask first.
- [ ] Next, if wanted: Pro post-filters with spec.entities; backoff skips a 401/403 key; Azure
      distillation path; Pro rule-coverage check.
- [ ] Azure: replace the invalid second key in the `gemini-keys` secret (user, config only).

## Parallel suite cases (D-73)

- [x] Push `vaibhav/intelligent-edison-l6061z` and open PR #12 into main (carries `cleanup/production-ready`'s 6 commits).
- [x] PR #13 (fixture vs Chromium escaping + booleanEnvFlags) and PR #12 merged 2026-11-03; deployed as `97ea0c9`; main CI green.
- [ ] On Azure (user): `MAX_CONCURRENT_RUNS=4 MAX_PARALLEL_CASES=4 SUITE_CASE_CONCURRENCY=4 PLAYWRIGHT_VIDEO=on`
      (user chose 4 straight away, not a pilot at 2). Watch `RestartCount` and false-failure rate; fall back to 3.
- [ ] Measure first if possible: `EXTENDED_LOGGING=true` for a few runs (10-insights.json per-case times).
- [ ] TD-180 follow-ups: count discovery/primary/replay browsers in the same slots; a "run alone" marker for
      dependent cases; parallel replay (`replay.ts`).

## Azure findings (2026-11-03 snapshot) â€” user to decide

- [ ] Mount the `runs` volume at `/app/runs` (not mounted in any kept revision).
- [ ] Why MAX_CONCURRENT_RUNS went 4 -> 1 on 2026-10-28 14:50 (activity log).
- [ ] Model auto-upgrade vs the LLM cache key; Log Analytics 0.5 GB cap; unused ACR + storage account; TLS 1.2.


## Repo clean-up (2026-11-02, branch `cleanup/production-ready`)

- [x] Commit (one per step) and push the branch â€” done (6 commits on `8bcc3e4`, verified 2026-11-03).
- [x] In main: its 6 commits via PR #12, its last commit (`647d41a`) via PR #16. Branch retired 2026-11-04.
- [x] After merge: nothing to change on Azure (no setting was renamed; GEMINI_EMBED_MODEL was never read).
- [ ] CLAUDE.md is 208 lines against its own "under 200" rule (216 before PR #17).

## Shared discovery per project (D-72) + the main merge

- [x] Commit D-72, then push the branch â€” in main via PR #11 (2026-10-28).
- [x] Turn on in Azure: `PROJECT_DISCOVERY_SHARING=true` â€” live (2026-11-03 snapshot).
- [x] ~~Update `app.yaml`~~ â€” obsolete: `app.yaml` moved to the `archive` branch (2026-11-04); the live settings are
      read with `az containerapp show` (see journal 2026-11-03).
- [ ] First real check: two runs of one project, same URL + login â€” the second should say "Used this
      project's saved discovery". Costs AI money for the plan/case steps â€” ask first.

## Jira Phase 1 (D-71)

- [x] Commit and push â€” in main via PR #11.
- [ ] User's first real check: `JIRA_ENABLED=true`, restart, Connect Jira, fetch TBS-1. Free (no AI).
- [ ] Before Azure: add `https://<host>/api/jira/callback` in the Atlassian console + `JIRA_REDIRECT_URL`;
      enable Distribution -> Sharing so other users can connect; TD-178 if more than one replica.
- [ ] Phase 2 (later, needs `write:jira-work` + re-consent): create bug, comment, attach, link.

## Run insights on main (D-61)

- [x] Open a pull request for `vaibhav/intelligent-edison-l6061z` into `main` (merged as PR #10).
- [ ] One real run with `EXTENDED_LOGGING=true` to read a real `10-insights.json`. Costs Gemini â€” ask first.
- [x] Before any merge of `vaibhav/determined-dijkstra-0t2ec9`: renumber its clashing D-/TD- records and
      take `main`'s `src/insights.ts` (it has the lazy builder and the `scrubRunSecrets` layer).

## Pro document intake (D-53)

- [ ] **One real end-to-end check** with a real document and real Gemini. Everything so far used a
      mocked model. Costs money â€” ask the user first.
- [ ] Confirm production `GET /api/health` shows `env.GEMINI_API_KEYS.set: true` before turning
      `SPEC_INTAKE_ENABLED` on: distillation is the first call pinned to Gemini under
      `LLM_PROVIDER=azure`.
- [x] Pull request #8 opened and merged into `main`.
- [ ] Later (Pro's own logic): a structural link from a generated case to the rule it proves, so
      `outOfScope` can be enforced in code, not only in the prompt (D-53, "A gap, stated").
- [ ] Later: if comparison warnings are ever persisted, phrase them without quoting the document
      (D-53).

## Salesforce org login hardening (D-64)

- [ ] Commit and push (ask first), then a PR when the user asks.
- [ ] First real-org run (ask first â€” costs money, holds the run slot): check TD-171 (does a fresh
      browser get the email-first screen?) on the generated test's first login screenshot.
- [ ] TD-172 â€” fix the one-screen race in `loginOnPage` for every site (needs its own decision).
- [ ] TD-173 â€” stop screenshotting login steps in generated tests (username visible). Done for
      fixed-login Salesforce runs (D-65); every other run still does it.
- [ ] If Developer Edition orgs should be testable, widen `classifyOrg` (refused today, by choice).
- [ ] Pro follow-up still waiting on the user: the one-way comparison + quoted warnings brief (B3/B4, 12b).

## Fixed Salesforce login (D-65, plan B)

- [ ] Commit and push (ask first). Then a PR for `83bf2bc` + D-65 when the user asks.
- [ ] First real-org run with `SALESFORCE_FIXED_LOGIN=true` (ask first â€” costs money): the user's scratch
      org `ruby-data-2200-dev-ed.scratch.my.salesforce.com`, one "Create an Account" case and one
      "Log in with valid credentials" case. Check step 1 lands on Lightning, and TD-171.
- [ ] TD-174 â€” a test that runs `salesforceOrgLogin.ts` and the spec helper on the same pages.
- [ ] TD-175 â€” negative login cases on a two-screen login (plan C: why screen 2 was not captured).
- [ ] TD-176 â€” allow `test.salesforce.com`, check the landed host after login.

## Pre-existing, found or re-confirmed this session

- [ ] `tests/booleanEnvFlags.test.ts` fails: remove `DISCOVERY_LIVE_DOM` and `SALESFORCE_ENABLED`
      from its RESERVED list (both now have readers).
- [ ] `tests/safeClickBrowser.test.ts` "still navigates a REAL href" fails.
- [ ] TD-110 â€” intermittent tenancy pair-run failure.
- [ ] Playwright browser version mismatch in the cloud container (see `03-progress.md`) â€” either pin
      the image's browsers or document the symlink workaround in the setup script.
- [ ] `CLAUDE.md` is 216 lines against its own "under 200" rule (AGENTS.md is now a pointer, 2026-11-02)
      (`archive:docs/archive/FINDINGS_2026-09-28.md` Â§6.3).

## Claude provider (D-66)

- [ ] Commit and push (ask first).
- [ ] One real call with the user's own key (ask first â€” costs money): set `LLM_PROVIDER=claude` and
      `ANTHROPIC_API_KEY` in `.env` on the laptop, run one small saucedemo run, check
      `08-llm-usage.json` says `claude`. If attempts time out, raise `LLM_TIMEOUT_MS`.
- [ ] Later, only if asked: a UI switch for the provider (needs a new route â€” platform rule 1).

## Pinned ?login Salesforce login (D-67)

- [x] Commit and push â€” `a700c1d`.
- [ ] One real run with `SALESFORCE_FIXED_LOGIN=true` + `SALESFORCE_LOGIN_PARAM=true` on the scratch org
      (ask first â€” costs money). Restart `npm run serve` first.
- [x] `SALESFORCE_ALLOW_ALL_ORGS` (D-68) â€” committed `0da6005`.
- [x] Production warning on the run screen + HTML report (Phase A) â€” `69dbe17`.
- [x] Phase B: `[insight]` run logs + `10-insights.json` (D-69) â€” built, commit when the user says.
- [ ] Insights not yet covered: pages discovery skipped (and why), timing inside discovery's crawl loop
      â€” need hooks in hybridDiscovery.ts.
- [ ] Turn EXTENDED_LOGGING on for one real run (ask first â€” costs money) and read 10-insights.json.
- [ ] Separate, found 2026-10-22: text asserts built from hidden labels ("Global Header") and glued
      region text fail after a good login â€” proposed: ground text asserts against landmark names.
      Needs that run's 04-ir.json to confirm.

## Salesforce post-login (D-70)

- [ ] Commit and push (ask first).
- [ ] One real run on the scratch org (ask first â€” costs money): expect no false "blocked"; the search case
      compiles past "/"; the homepage case labelled "Only checked that login works".
- [ ] TD-177: show the model the post-login page for a login-URL case (deferred, medium risk).
- [ ] Later option: `?startURL=<path>` on the login (verified by hand to land on Accounts) to start a test on
      its own page.
- Decided 2026-10-22 by the user: app only â€” no Setup pages, no portals (`my.site.com`).

- [ ] Merge agent/s1-agent-loop, agent/s2-site-map, agent/s8-heal-diff, agent/record-ui into prototype/recorder-browser-worker; full suite alone; push (2026-12-01)
- [ ] Multi-purpose agent slices S3, S4, S5, S6, S7, S8 rest (design: Desktop/new/reports/Multi-purpose agent design.md)

- [ ] Form-fill skill + no-progress stop (agent/form-fill), review, merge, live fileeater run, push (2026-12-01)
- [ ] Measurement harness (I0) and trimmed page view (I1) per the intelligence research
- [ ] Decide: apply project_signin + project_map migrations; blocked-not-failed for all replays

- [ ] Sprint 2: one goal box, approved success checks, definite verdicts; live on fileeater, qa-practice, saucedemo (in progress, agent/sprint2-any-goal)

- [x] (2026-12-03) Sprint 3a: finish G3 slice 3, G1-G3 slices 1-2, G4, G5, merge 1->2->3, live done-check. Decide on the model 'ask' PIN leak (pre-existing).
- [x] (2026-12-03) qa-practice 4/5 on fa64a49
- [x] (2026-12-03) Sprint 3a live done (closed by the user)
- [x] (2026-12-04) OTP wall fix, scorecard merge + P2a, bench 3a tasks, full suite
- [ ] (2026-12-04) Sprint 4: re-record DONE (ef478e4); live baseline running; slice 1 built (ada7ef7), slices 2-3 building; then gates, merge 1->2->3, after-scorecard
- [ ] Backlog: saucedemo.com -> www redirect keeps the run "waiting for sign-in" (origin check); "Open Menu" wasted click; report "Expected"/"Check" text shows the model plan note; repeated "Planned N fields" lines; goal steps not ticked on form-only runs.
- [ ] (2026-12-04) Agentic discovery D1-D3 build (discovery/sprint1): slices 1-2 done; 3-4 building; then 5-6, 7; then regression phase incl. Sprint 4 resume

- [ ] Northwind gets no gain from EXPLORE_STRONG_CHECKS or REPLAY_FAIL_ON_SERVER_ERROR (2/12 both ways): find why before trusting the Greenleaf number (2026-12-14)

## Review fixes (2026-12-18, release branch)
- [x] Jira saved-map prompt uses the submitted text; saved-account scrub parity; tolerant planner quotes; README flags.
- [x] src/agent: misread replies fall back to the model; generalize email-domain, new-record and inline-editor checks (recordCheck.ts); quoted page-name literal no longer typed (2026-12-18).
- [x] Re-record intake, intake-missing, wall with all AGENT_* and EXPLORE_TEST_SITE_REMOVE off; bench.test 37/37 (2026-12-18).
- [ ] Ask before commit and push on lakshya/release-agentic-api-react.
- [ ] Confirm tests/generalAgent.test.ts on CI (crashes locally on the stand-in browser).
- [ ] After deploy: turn on AGENT_GOAL_FIELD_CORRECTIONS, AGENT_GOAL_CLICK_HINTS, AGENT_VERIFY_NEW_USER, AGENT_VERIFY_CALENDAR_REMINDER on Azure.
- [ ] Install the Playwright 1.51.1 Chromium on this laptop (`npx playwright install chromium`).

### Now (2026-12-21 18:10)
- [ ] Sign-in loop fix: stored login used, post-login items not skipped, Hand back continues, logout refused, auto-resume
- [ ] Audit findings (5 areas): fix confirmed high/medium; lows to TECH_DEBT.md
- [ ] Restart :3001, user retests explore on a login site; ask before commit
- [ ] (23:12) Must-fix pass from Opus check: username PASSWORD_REF on refocus, auto-resume only after a captured sign-in, M1 ping false positive, F4 pausedAt on real wait paths, AgenticPage 404 polling; then Run + Loop checker items
