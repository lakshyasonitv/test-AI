# Progress - where we are

*Update 2026-12-22 14:55: batch 2 (explorer forms) done and proven live: EXPLORE_FORM_RETRY (default ON) keeps a form open after a validation error; the saucedemo explore now maps checkout step two and checkout-complete (runs/2026-12-22T09-18-28-671Z-c51fcb08). Batch 1 also seen live (runs/2026-12-22T08-26-32-920Z-1083c6b6: 4 min vs 8.7, both cases passed). All UNCOMMITTED. Open: the planner retry can still list a part as uncovered instead of planning it (offered: run the review round automatically for it). Start here: journal/2026-12-19.md, last lines.*

*Update 2026-12-22 13:20: ba513e1 pushed earlier today. Three fixes from the saucedemo checkout run are built, Opus-checked, reworked and verified, and are UNCOMMITTED: (1) trace default off (Playwright 1.51.1 hang on failed tests, TD-234); (2) planner keeps a request part the model dropped (narrowed remainder check, review-round skip, attempt-1 fallback); (3) IR wrongPage page-trail check from structured savedSiteMap.moves, flag IR_PAGE_TRAIL_CHECK default ON. tsc clean; full suite 6149 passed, 1 failed = leftover test folders (TD-235), passes once they are moved aside. :3001 restarted on this code. Follow-ups offered: explorer fills forms to get past them; mark a case partly covered when the map ends early. Start here: journal/2026-12-19.md, last lines.*

*Update 2026-12-21 23:12: 5 parallel Sonnet fixes done, Opus check 3/5 in with 5 must-fix items (see journal), uncommitted. 18:10: sign-in loop fix (wf_37e36fd6-3a3) + 5-area Opus audit (wf_16eadb1c-457) running, deadline 19:10, uncommitted. 17:15: Lottery+Flipkart generic batch DONE, reviewed twice, live-tested ($0.11, no junk values, no false pass), cassettes fresh; committed 0adfc24 and pushed to lakshya/release-agentic-api-react; 5 live findings next. 15:20 (verify + re-review switched to parallel). 14:50: batch done + reviewed (14 findings); fix round wf_95f3d696-66a finishing, then verify, re-review, cassettes, capped live tests. Earlier 12:40: reader fix done (Lottery 13 controls live); batch builders B + A1 done, A2 running, then verify + review + small fix round + capped live tests ($0.20). Earlier same day: Lottery (Salesforce Experience Cloud) baseline found explore reads 0 controls and says passed (GID/getElementById on synthetic shadow). User: fix the Lottery batch BEFORE cost options 1/2; EXPLORE_DEEP_DOM default ON; made-up data only for form goals. Flipkart 9 fixes done (unreviewed); reader-fix workflow wf_eab14e25-917 running. All uncommitted. Start here: journal/2026-12-19.md, Session (2026-12-21).*

*Update 2026-12-18: review fixes for main (f48b8d2) done and tested on lakshya/release-agentic-api-react, uncommitted: misread replies, generalized LMS checks (recordCheck.ts), Jira prompt, scrub parity, planner quotes, README/.env.example, TD-231, 3 cassettes re-recorded. Waiting for commit/push OK. See journal/2026-12-18.md Session 3.*

*Update 2026-12-18: saved persona logins and suite "Run as" built on top of main's personas behind SAVED_PERSONAS_ENABLED (D-103, TD-229), on branch vaibhav/friendly-euler-absxxa. The first persona design (own table, own flag) was set aside after main gained personas and the sealed project login. Offline tests and a stubbed-API browser check pass; no live org run; the run_as migration is written, not applied. Open as PR lakshyasonitv/test-AI#24. See journal/2026-12-18.md.*

*Update 2026-12-17: fixed repeat scrolling in goal runs and bound the exact quoted title in the Calendar editor behind AGENT_VERIFY_CALENDAR_REMINDER. Chromium verified exact-title creation, generated replay, and a wrong-title result. The live LMS retry passed after assisted date selection and the agent verified one matching Calendar entry after Save. See TD-225, TD-226, and journal/2026-12-17.md.*

*LMS map update 2026-12-16: recovered the December 16 exploration into the signed-in map and fixed merges for runs that sign in from a Visitor seed. LMS has 26 stored signed-in screens. The project tab can load the latest saved map and refresh on demand. Changes are local.*

*Update 2026-12-16: Phase 1 is pushed as 68be274 on lakshya/release-agentic-api-react, based on main at 1f2ed7e. Phase 2 adds an opt-in encrypted project account to ordinary case and suite replay behind REPLAY_PROJECT_LOGIN_ENABLED. Phase 2 is local and verified against a synthetic login in Chromium. See journal/2026-12-16.md.*

*Update 2026-12-15: combined Lakshya/agentic (b88af88) and feat/qa-all-features (b583350) in codex/agentic-qa-integration. The merge is uncommitted pending approval. See journal/2026-12-15.md.*

*Update 2026-12-14: round 1 committed on Lakshya/agentic (case-quality score, F11/F12 behind AGENT_GOAL_CLICKS + AGENT_GOAL_LITERALS, 27 cassettes re-recorded, bench.test 37/37). Baselines: Greenleaf 5/12 breakages caught, Northwind (held out) 2/12. Round 2 (setup bug behind the 5 false alarms, EXPLORE_STRONG_CHECKS) is being built, uncommitted. Start here: journal/2026-12-13.md Session 4.*

*Update 2026-12-13 (Session 1): audit + research of the agentic feature done. Building, uncommitted: case-quality score in bench (npm run bench -- --cases, zero model calls, Greenleaf + held-out Northwind) and F11/F12 for goal runs behind AGENT_GOAL_CLICKS (+ a literals flag). Goal runs were found to refuse every non-form Save/New/Create/Edit button. Prompt + site map -> tests is designed, not built. Start here: journal/2026-12-13.md.*

*Update 2026-12-12 (Session 4, final testing round; latest: 6f24d27 pushed, TD-223 F1/F2/F10/F13/F14 fixed + confirmed live, uncommitted; 27 cassettes re-recorded flags-off, bench.test green; 9371f91 pushed to origin/Lakshya/agentic): flags of Sprints 4/7/8/9 on in .env; live: goal run with site map passed, explore + alert cases + AI test plan work, heal works server-side end to end. 15 findings filed as TD-223; fix batch for 7 of them built uncommitted, Opus review running; tenancy test shows the heal routes were never added to RUN_SCOPED_ROUTES. Salesforce replay test waits for the user to reconnect an org. Update later same session: TD-223 fix batch (7 fixes + tenancy rows) reviewed, applied and confirmed live (heal review UI, demoblaze remove/after case/Cart name/field css); uncommitted, waiting on the user's OK. Start here: journal/2026-12-12.md, last lines.*

*Update 2026-12-12 (Session 3, overnight, user asleep; user approved commit AND push on Lakshya/agentic for this run): Sprint 8 items 1-2 committed + pushed (honest suggestions, alert_contains, D-95/D-96, TD-219/TD-220). Next: land Track B as one commit, fix TD-219 before item 3, then items 3-5, Sprint 7, Sprint 9. Update later same session: TD-223 fix batch (7 fixes + tenancy rows) reviewed, applied and confirmed live (heal review UI, demoblaze remove/after case/Cart name/field css); uncommitted, waiting on the user's OK. Start here: journal/2026-12-12.md, last lines.*

*Update 2026-12-12 (Session 2): pushed cf75b9e (Track A). Sprint 8 items 1-2 and Track B fixes being built by three Sonnet builders; items 3-5 after Track B lands. Start here: journal/2026-12-12.md Session 2.*

*Update 2026-12-12 (later): lsfactory plugin registered in ~/.claude/settings.json (loads after restart). Track A fix round verified (tsc clean, 26/26 site-map tests); waiting on the Opus review of Track B and the test-file audit; then commit both on Lakshya/agentic only. Start here: journal/2026-12-12.md, "Next time start here".*

*Update 2026-12-12 (Session 1): Sprint 4 started. Track A (site map hint in goal runs, AGENT_SITE_MAP, D-93) built and uncommitted; Track B (parked Sprint 4 merged behind four off flags, worktree branch sprint4/flagged) running. Start here: journal/2026-12-12.md.*

*Update 2026-12-11 (Session 1): new plan from the user: sprints 3 -> 4 -> 8 -> 7 -> 9, no live testing until all are done. Found: the agent never reads the site map; suggested cases are only reachability checks. Proposed a model test-plan step checked by code, and the site map used by default in New test with the route shown before the run; four questions are waiting on the user. Start here: journal/2026-12-11.md.*

*Update 2026-12-10 (Session 11): server restarted on usual local settings (sign-in off, 127.0.0.1:3001). Nothing else changed. Start here: journal/2026-12-10.md Session 10.*

*Update 2026-12-10 (Session 10): first signed-in explore on this laptop works (401/403 without sign-in, run rows carry project). It found a crash: one explore's error stopped the whole server (TD-218), now fixed, tested and pushed as fbd1267. Start here: journal/2026-12-10.md Session 10.*

*Update 2026-12-10 (Session 9): agent runs can run with sign-in on behind AGENT_RUNS_WITH_SIGN_IN (D-92), explore run project race fixed, TD-217 secret answers hidden, Docker image now builds the React app. Route-tested only; committed and pushed as ded7a17. Start here: journal/2026-12-10.md Session 9.*

*Update 2026-12-10 (Session 8): three live explore bugs fixed (form answered by an alert, late product data, late add-to-cart alert); honest status report written as a Claude Doc (https://claude.ai/artifact/MEFpPaPTrKa364hQpeJ6tV, about 50% overall); all work committed and pushed on Lakshya/agentic. generalAgent on current code: 48 pass, 2 timeouts under low memory. Start here: journal/2026-12-10.md.*

*Update 2026-12-09 (Session 7): agent review done (waste is harness loops, not the model); quick wins 1-4 in. generalAgent: HEAD 53/53 pass, today's snapshot under test. Start here: journal/2026-12-09.md Session 7.*

*Update 2026-12-09 (Session 6): Opus review findings (14) all fixed; demoblaze add-to-cart setup (alert + same-site write) and late product heading fixed; full suite 4316 pass, failures = stale bench x3 + generalAgent stalling (unsettled, blocks commit). User is now testing on their own. All uncommitted. Start here: journal/2026-12-09.md, Session 6.*

*Update 2026-12-09 (late night): test-case quality reviewed with the user and fixed: setup only where needed, site-frame dedupe, url checks, clean submit steps, multi-page journey cases, forms get explorer budget, no fake sign-in on password practice pages, single-label field names + durable css for multi-label fields, Bootstrap pop-up field lookup (modal-footer scope bug). Independent Opus review running; then full suite, fresh demoblaze/qa-practice runs and before/after comparison. All uncommitted. Start here: journal/2026-12-09.md, Session 5.*

*Update 2026-12-09 (night): map fixes confirmed live (demoblaze 3 screens/32 one-click moves, pop-ups and filters as child branches, checkout to thank-you; qa-practice sidebar sections open). Run screen now two columns: live browser + steps | live site map, cases below, details folded; reload reopens a run and leaving no longer stops it. Test cases revived: suggest() 0 -> 8 on demoblaze (reach/dialog/change/submit), 6/7 no-input cases pass live with no model. Fixed: sign-in loop on password practice pages (notSignIn), checkout saved as setup (countsGrew). All uncommitted. Start here: journal/2026-12-09.md, Session 4.*

*Update 2026-12-09 (late): demoblaze checkout reached (user typed the card; run d7a3c9bc). Map granularity fixes (one move per click, pop-up names, canonical routes, tab pages split, javascript: links, slow navigation, graph child branches) implemented and independently reviewed; review must-fixes and a run-screen layout rework (tabs + single "Needs you" bar, keep look) are in progress. Next: rebuild, restart, fresh demoblaze + qa-practice runs to check maps and the new screen, re-score Greenleaf/Northwind, then parabank. All uncommitted. Start here: journal/2026-12-09.md, Session 3b.*

*Update 2026-12-09 (evening): independent Opus review of the explore fixes; the user allowed src/agent edits; rework moved the sign-in recheck, plan need and item-start reload into src/agent and fixed the review's bugs (alerts, dialog fields, same-URL matching, pop-up fall-through, reveal steps, heading checks, anchors). tsc clean, 4197 tests pass, 3 bench cassette tests stale as expected. Live Greenleaf/Northwind re-score running. 27 cassettes need one re-record (ask first). All uncommitted. Start here: journal/2026-12-09.md, Session 3.*

*Update 2026-12-09 (afternoon): demoblaze explore fixed in six steps outside src/agent (false sign-in wall, script links, sign-in pop-ups, hidden-link reload, pop-up forms, alerts as messages, card question). Run f836a48d in progress with Test site on. Next: let the user answer the card question, then re-check Greenleaf 13/13. All uncommitted. Start here: journal/2026-12-09.md, Session 2.*

*Update 2026-12-09 (evening): React-only step 1 committed + pushed (1de292a). Part B: Greenleaf map -> 9 saved cases, replay 6 pass / 2 fail / 1 blocked; broken-shop check caught 5 of 6. Fixed (uncommitted) reveal cases losing their revealing click and weak 'Checkout' expectations. Part A: demoblaze stopped at 5 screens because the agent loop reads the sign-in signal before the page's CSS loads (hidden Bootstrap modals look like a login); fix in src/explore/run.ts atWall in progress. Start here: journal/2026-12-09.md, Session 1.*


*Update 2026-12-09 (later): one branch, Lakshya/agentic (pushed to eb34631). On top, uncommitted: React app only, step 1 (REACT_UI_ONLY on locally: / opens /app/, classic UI at /classic/). Start here: journal/2026-12-08.md, Session 5.*

*Update 2026-12-09 (later): site map built into the app as a connected picture, behind SITE_MAP_GRAPH_ENABLED (off): src/explore/siteGraph.ts + web SiteMapGraph.tsx, on Lakshya/agentic (the single working branch, created by the user at 299d152; no per-task branches), committed a802751 and pushed to origin; SITE_MAP_GRAPH_ENABLED=true in .env. tsc clean, 8 new tests. Start here: journal/2026-12-08.md, Session 4.*

*Update 2026-12-09: branch discovery/explore-backtrack (uncommitted): explore runs now close covering pop-ups, backtrack when an item is stuck and ask the person instead of stopping inconclusive. Tests and tsc clean. Live learnvibes re-run: complete, 15 screens, 51 moves (was stuck_repeatedly, 34). Commit waits on the user. Start here: journal/2026-12-08.md, Session 3.*

*Update 2026-12-08: new laptop. Repo at Documents\test-AI on discovery/case-library; bundle branches restored; server on :3001 with restored .env. New LLM key + Salesforce connections file in ~/.testbench-secrets (old ones lost: reconnect orgs, re-enter sealed secrets). DB caught up on migrations (20260910120200 user_id FKs deliberately skipped, see 02-decisions.md); agent settings work. Start here: journal/2026-12-08.md, last block.*

*Update 2026-12-06: harness-r4 factory round. Fable research is done (reports/Agentic harness design and optimization.md). PRD approved: 6 items, AC1-AC25. The Architect wrote architecture.md and 8 slices. Product Lead round 1 was REVISE (13 items, applied); round 2 was REVISE with 2 text fixes, which the Foreman applied and verified. Slice 1 (cost/error log) APPROVED at 344a396 after 3 rounds; sprint1 fast-forwarded (2026-12-07). Slices 2-7 run in workflow harness-r4-build. Order (user): build slices 1-7 first, then the slice 8 live test phase. Start here: journal/2026-12-06.md, last block.*

*Update 2026-12-05 (afternoon): the 3 long-standing bench misses are fixed with general changes (file-input attach, roleless text controls, dead-click feedback, bench confirm ticks). Live 3x: intake-reworded, roleless and basket-dead each 3/3; 23/24 overall. Explore unaffected (Greenleaf 13/13, phase 2 +1 order). sprint1 and transitions at dfd6589: 27 cassettes re-recorded (27/27 live), recording guard added. Broken-link pages done (0429009). Single settle per turn merged (be80592, Greenleaf 148 s). Plan-reply normaliser 479952b waiting for the re-record to finish; then the Northwind re-check; then Sprint 4.*

*Update 2026-12-05 (early hours, later): research sprint R1Ã¢â‚¬â€œR3 done (obscura.md, snapshots.md, models.md: stay on gpt-5-mini, no Obscura, fix inspect/find - merged). sprint1 at 106d106 with the resume-reach fix. Verifying phase 2 live; re-recording the bench. Before that: discovery/sprint1 at 28ec56f. Open issues are closed: phase-2 resume works (GL-1008 by Test card) and the poll is redacted. Full suite on a47bb5b: 3902 passed, 6 failed (load flakes, stale bench, multiTenancy table gap fixed in 486f596). Bench re-record is running. Research: R1 Obscura is not recommended, R2 snapshots is running, R3 GPT-5-mini vs GPT-4.1-mini is ready (28ec56f opt-in effort "none"). Start here: journal/2026-12-05.md Session 9.*

*Update 2026-12-05 (late night): discovery/sprint1 at bffa1ec, merged: code records the card branch, and multi-step replies are reduced to their first step. Greenleaf run 10 passed: 13/13 screens, 15/18 transitions, 0 duplicates, the card branch recorded by code, exactly 1 order (GL-1005), 13 calls, 28k tokens. Northwind on bffa1ec: 13/14 screens, 13/16 transitions, 11 calls, 21k tokens (was 23 calls, 46k). Next: the remaining open issues, then the research sprint. Known limit: thin book pages are not grouped (1 duplicate on Northwind). Start here: journal/2026-12-05.md Session 6.*

*Update 2026-12-05 (night): discovery/sprint1 at 7ddc0ba. 5 more general fixes merged (sign-in selector scoped to its form, stuck items in coverage, blocked-case steps, shape grouping for control-less record pages, report wording). Latest scores: Greenleaf 13/13 screens, 15/18 transitions; Northwind held-out 13/14 screens, 13/16 transitions (every edge reachable without the library card). Re-runs on 7ddc0ba in progress. Start here: journal/2026-12-05.md Session 5.*

*Update 2026-12-04 (night): Discovery D1Ã¢â‚¬â€œD3 harness is built on discovery/sprint1 (wt-disc-s1, now e35e8b7). Regression round 1 (7 general fixes) made the live Greenleaf demo reach Checkout Ã‚Â· Confirmation: 13/13 screens, sameUrl 4/4, exactly 1 order, 9 calls and 19k tokens. Next: make the card branch always recorded as blocked ("Test payment method needed"), check the {{phone}} token in replay, transitions 10/18, then the Northwind held-out re-run. Sprint 4 paused on sprint4/merge. Start here: journal/2026-12-04.md Session 10.*

*Update 2026-12-04: Sprint 3a done. Sprint 4 pre-work: OTP wall fix (bb696f6), scorecard merged (6a1ab1b), bench 3a tasks (0558091), full suite green apart from the stale cassettes. Live re-record running (settings come from ../test-AI/.env). Then the baseline and slices 1-3. Local only, not pushed. Start here: journal/2026-12-04.md.*

*Update 2026-12-02 (evening): pushed 63f0fda (Sprint 2b + purchase guard). Sprint 3a building through lsfactory: slices 1 and 3 in worktrees, slice 2 next; slice 3 in G1 round 2.*

*Update 2026-12-02 (later): purchase guard + per-project Test site switch in review fixes (fix/purchase-guard). Sprint 3a "End result works" designed; now run through the lsfactory pipeline (.factory/, PRD being written; one check-in with the user after the PRD). Sprint 3 scorecard waits for the guard merge.*

*Last updated: 2026-12-02. Branch `prototype/recorder-browser-worker`. Pushed: Sprint 2 (d9831d4). LOCAL on top: Sprint 2b merge 69e7c4e (replay without AI: the person's sign-in captured with `${env:TEST_PASSWORD}`; unique element addresses instead of nth; role-less dropdown `pick`; sign-in walls end "waiting") and board commit 0444848. Full suite after the merge: 3658 passed, 1 load timeout (lookupLive). In flight: **purchase guard** (fix/purchase-guard, worktree tb-purchase-guard; urgent, after the agent clicked "Confirm order Ã‚Â· Ã¢â€šÂ¹336" on the real store sabjimitra.com) and **Sprint 3 scorecard** (agent/sprint3-scorecard, worktree tb-sprint3, reviewed; waits for the guard merge, then rebase + one re-record ~137k tokens). Start here: when the guard reports, Opus review, merge, check no run is active, restart 3001, then Sprint 3. See sprints.md and journal/2026-12-02.md.*


*Last updated: 2026-12-01, later. Branch `prototype/recorder-browser-worker`; `6186c5c` (the D-86 work below) is
pushed. On top of it, LOCAL commits (not pushed): **Salesforce sign-in first (D-87).** A project can be bound to one
of the organisation's Salesforce org connections (`project_signin`; migration
`20261201120000_project_signin.sql` written, NOT applied). With a binding, a replay that names no connection uses
it, `POST /api/replay/unattended` records a missing/expired connection as `blocked` + `needsAttention`, and a live
PDF trial on that org signs in through the server and can be saved. A failed sign-in is `blocked`, never `failed`.
No binding = exactly as before. Verification: tsc, web typecheck and web build clean. Full `npx vitest run` (258 files, 3445 tests): final run 3422 passed, 23 skipped, 0 failed. Earlier runs
that day: one real failure from this work (a source-text test pins the `runReplay({ runId, cases, label: runLabel,
creds` call; fixed by keeping it on one line), TD-212 races (scoped in the test), and 20 s timeouts in
`specRoutes` test 15 (it reads ~3,000 files under runs/; now 90 s) and once `irHiddenInputs` (passed alone).
Proven only against a stand-in frontdoor on 127.0.0.1; next: apply the migration (user's go), bind the real org,
run and save a live trial, replay it. Open: TD-205 (unbound/other apps), TD-213, TD-214. See journal/2026-12-01.md.*

*Last updated: 2026-12-01. Branch `prototype/recorder-browser-worker`. Garvit's upload work is merged
(`c067dc9`). On top of it, two local commits (pushed later that day as `6186c5c`):
- A passed live PDF trial can be saved as an ordinary test and replayed with no model (D-86).
- Uploads are stored as `<name>-{{uid}}.pdf`; `replayGaps` records what a saved test cannot repeat yet.
- The save route allows a trial only when it passed with no gaps. Before this fix the route refused every
  trial save with 409.
- Text checks with no target are narrowed to visible elements.
- `TESTBENCH_ASSET_DIR` is now forwarded to the test runner.

Verification: tsc, web typecheck and web build are clean. Full vitest run: 3386 passed, 23 skipped
(255 files). An earlier run had one cross-file flake (TD-212).

Proven only on a synthetic site. No real Salesforce trial can be saved yet, because each needs a hand
sign-in (TD-205). Open gaps are TD-204..TD-211. See journal/2026-12-01.md.*
---
project: Testbench
status: active
last_log: 2026-12-23
---

# Progress — where we are

`/brain` reads this file down to `## History

Previous state before the local main update:

## Current state

*2026-12-10 (main) + 2026-12-17 (feat/test-drive merged with main).*
- **Working branch `feat/test-drive`:** `origin/main` merged cleanly (`D-99..D-102` for Plan D), with single-flag Fail-First `TRIAL_RUN_ENABLED` (default off, zero impact on current runs) ready for local verification.
- *From main (2026-12-10):* `80add99` is the API testing work (`D-92`/`D-93` on main), plus React UI, agentic runner, live recorder, and personas.
- `local/run-creds-from-env` (`d4b66d6`) stays **local only: never push it.**

## Start here next time

00. *2026-12-22 11:40 (newest):* the explore sign-in audit fixes and the Fable re-check fixes are DONE and VERIFIED but UNCOMMITTED on top of 0adfc24: final Opus check READY TO COMMIT, full suite 6108 pass (remaining failures known: jiraBrowse/otpPause machine-only, exploreNoModelReplay load timeout), bench 37/37 after re-record, :3001 restarted on the final code. Committed and pushed as ba513e1 on lakshya/release-agentic-api-react; main untouched. Next: user checks saucedemo explore on localhost; TD-233 items when they bite. Details: journal 2026-12-19.md, last entry. Known limits: TECH_DEBT TD-233.
0. *2026-12-19: main = 9e9a0cc (deployed). Uncommitted and fully verified on lakshya/release-agentic-api-react: HEAL_KEEP_CHECKS (D-104), 17 flags default ON (onByDefault), GOAL_REPLAY_OFFER (src/server/goalReplay.ts, IR meta.goal, AgenticPage offer); cassettes re-recorded with default-on flags TRUE.* Next: review that batch, full vitest alone, re-record cassettes with the new defaults (default-on flags true, others false), ask to commit. Teammate still to run the az flag command (only needed now for flags that stay default off). Open: goal-run tokens on the run page, Log Analytics, deploy kills running runs, CI merge gate, saved-personas migration.
1. Run local tests / UI check on `feat/test-drive` with `TRIAL_RUN_ENABLED=true` (or off to confirm baseline).
2. *From main:* `applyCredentials` password leak fixed in default path (TD-222); API tests next items (per-role permissions, 200 records, duplicate rules, OpenAPI import).

`; `/brain log` rewrites the two sections below. Everything
under `## History

Previous state before the local main update:

## Current state

*2026-12-10 (main) + 2026-12-17 (feat/test-drive merged with main).*
- **Working branch `feat/test-drive`:** `origin/main` merged cleanly (`D-99..D-102` for Plan D), with single-flag Fail-First `TRIAL_RUN_ENABLED` (default off, zero impact on current runs) ready for local verification.
- *From main (2026-12-10):* `80add99` is the API testing work (`D-92`/`D-93` on main), plus React UI, agentic runner, live recorder, and personas.
- `local/run-creds-from-env` (`d4b66d6`) stays **local only: never push it.**

## Start here next time

1. Run local tests / UI check on `feat/test-drive` with `TRIAL_RUN_ENABLED=true` (or off to confirm baseline).
2. *From main:* `applyCredentials` password leak fixed in default path (TD-222); API tests next items (per-role permissions, 200 records, duplicate rules, OpenAPI import).

` is frozen. From 2026-11-19 on, the journal is the history.

## Current state

*2026-12-23.* Working branch `vaibhav/confident-brown-p4w0cm` (cloud session, based on 9a42955), pushed at 0da87a6. No pull request.
- **Committed (0da87a6):** Salesforce personas sign in through an org connection (D-105, TD-229 h to m), behind
  `SAVED_PERSONAS_ENABLED`. No migration added. See journal/2026-12-23.md.
- **Live:** not checked this session. main was 9e9a0cc deployed on 2026-12-19; ba513e1 and 9a42955 are on
  `lakshya/release-agentic-api-react`.
- **Tests (2026-12-23, this container):** `tsc` clean, web typecheck clean, 39 affected files 729/729. Full suite (457 files): 6174 passed, 1 failed, 24 skipped. The failure, `tests/fableB.test.ts` "a classic caller still logs in on an anti-autofill new-password box", fails the same way on 9a42955 in this container (stand-in browser build 1243 for the pinned 1161), so it is not from this work; cause not found.
- **Not verified:** no live org run of Run-as; the card's "Sign in with Salesforce" button not clicked in a browser;
  whether `20261218120000_suite_cases_run_as.sql` is applied.

## Start here next time

1. Decide whether to open a pull request for 0da87a6.
2. User: apply the `run_as` migration, set `SAVED_PERSONAS_ENABLED=true`, connect two users of one org, sign each
   persona in on the Test login card, set Run-as on a suite, run it. Record the result in TD-229.
3. Then option A (suite default persona + bulk assign) and the picker fix (TD-229 f), then option B (assign a
   persona when a case is created).

## History

Previous state before the local main update:

## Current state

*2026-12-10 (main) + 2026-12-17 (feat/test-drive merged with main).*
- **Working branch `feat/test-drive`:** `origin/main` merged cleanly (`D-99..D-102` for Plan D), with single-flag Fail-First `TRIAL_RUN_ENABLED` (default off, zero impact on current runs) ready for local verification.
- *From main (2026-12-10):* `80add99` is the API testing work (`D-92`/`D-93` on main), plus React UI, agentic runner, live recorder, and personas.
- `local/run-creds-from-env` (`d4b66d6`) stays **local only: never push it.**

## Start here next time

1. Run local tests / UI check on `feat/test-drive` with `TRIAL_RUN_ENABLED=true` (or off to confirm baseline).
2. *From main:* `applyCredentials` password leak fixed in default path (TD-222); API tests next items (per-role permissions, 200 records, duplicate rules, OpenAPI import).



*Last updated: 2026-12-17 (later). `feat/test-drive` committed + pushed on top of `e26928e`: reverted `src/stages/ir.ts` (`30551e4`), removed extra sub-flags (`TRIAL_FIX_CHECKS_ENABLED`, `TRIAL_REPAIR_STEPS_ENABLED`) and duplicate helpers (`controlsFromSnapshot`, `phases`), extracted `tryRepairStep`, and put all of Plan D under the single `TRIAL_RUN_ENABLED` flag (default off, zero impact on current runs). Verified: `tsc` clean, `trialRun.test.ts` 41/41, unit suites 128/128. See `journal/2026-12-17.md`.*

*Last updated: 2026-12-17. `feat/test-drive` (on top of `bb66b24`): Fail-First test-drive (`repairOnFailure` under `TRIAL_RUN_ENABLED` in `orchestrator.ts` & `suiteRunner.ts`), speed fixes (`waitForTarget` fail-fast, `waitForNetworkSettle`, single-IPC `visibleCopy`), safety guards (main/dialog scoping, opposite/utility blocker, bad-landing + look-ahead rollback, Phase 3 main-first/title check), and Option 3 list-item stability (`ir.ts` rule when flag on + `structuralMainTarget` fallback). `tsconfig.json` & `vitest.config.ts` restored. Verified: `tsc` clean, `trialRun.test.ts` 41/41, `trialFailFirst.test.ts` 2/2, `booleanEnvFlags`/`irSystemPrompt`/`suiteRunner`/`suiteParallel` 130/130. See `journal/2026-12-16.md`.*

*Last updated: 2026-12-10. `feat/test-drive` pushed up to 23e6b21: (1) repair aims at the copy the page shows (`nth`) + records `tried`; (2) repair fits the test's GOAL (expected outcome in prompt, pick-an-item steps may choose another fitting item), never offers names with price/% off/countdown, lists `main` first. 36 trialRun tests. Phase 3 has never been reached on Amazon with its flag on (step 5 broke first). Left: Phase 5 (measure).*

*Last updated: 2026-12-09, later. `feat/test-drive`: Phase 2 pushed (c068dbe). Phase 4 built, UNCOMMITTED (D-92, on whenever TRIAL_RUN_ENABLED is — the user chose no new switch; no AI): the test-drive judges the page where it stops by shape (HTTP 403/429/503, CAPTCHA frame/form, a just-opened bare page) and a FAILED real run becomes "blocked" (wall) or "Unconfirmed"/truncated_no_assertion (failed at the same action the test-drive could not do). A pass never changes; no repair on a wall. 33 trialRun tests, 10/10 Phase 4 mutations caught. Not run live. Left: Phase 5 (measure).*

*Last updated: 2026-12-09. `feat/test-drive` (pushed up to 5051172; Phase 2 UNCOMMITTED on top): Phase 2 built (D-91, TRIAL_REPAIR_STEPS_ENABLED + MAX_TRIAL_REPAIRS=3, off): a broken click/fill/select/check/press is retargeted at a real visible control the AI picks from the page's aria snapshot; code builds {role,name}, keeps the value, and keeps it only if the step then works live. trialRun.test.ts 24 tests, 7/7 mutations caught. Not yet run live; Phase 3 also still unconfirmed live after 5051172.*

*Last updated: 2026-12-08. `feat/test-drive` (UNCOMMITTED on top of de89f63): first live test-drive (amazon.in 92cc0553) gave a FALSE break (search box "missing" 0.3 s after load; real run typed into it fine). Fixed: test-drive waits for the page and the element, screenshots the break, now runs before spec generation. Phase 3 built (D-90, TRIAL_FIX_CHECKS_ENABLED, off): a broken final check is rebuilt from what the page really changed (AI picks, code builds + confirms live); success cases never rewritten. Full suite 3377 passed / 1 failed (safeClickBrowser) / 23 skipped. Not yet run live with Phase 3 on.*

*Last updated: 2026-12-07. Plan D (write, test-drive, repair) chosen by the user to make steps better on every site (D-99). Phase 1 built on NEW branch `feat/test-drive` (from main 30551e4), UNCOMMITTED: `src/stages/trialRun.ts`, TRIAL_RUN_ENABLED (off), writes 12-trial.json per case, record only. tsc clean; full suite 3367 passed / 1 failed (safeClickBrowser, needs example.com) / 23 skipped, 255 files. Not yet run on a live site. See journal/2026-12-07.md.*

*Last updated: 2026-11-30. On `codex/recorder-dashboard-fix`, first file-upload vertical slice is
implemented but uncommitted: default-off flag, recorder file picker/raw route, opaque local asset
store, hidden/custom chooser interception, multi-file and drag/drop, iframe chooser paths, upload
IR/editor text, live and generated Playwright replay, and real-browser/tenancy tests. Focused rerun
386/386. Production asset persistence/private-runner sync and asset-library lifecycle
remain. Existing React badge removal is also uncommitted. See journal/2026-11-30.md.*

*Last updated: 2026-12-02. Browse Jira (D-87) committed + pushed on `pro/salesforce-org-context` (474ed09), not on main. New, UNCOMMITTED: the Jira sign-in renews itself (D-88), memory only, for every user, no setting. See journal/2026-12-01.md.*

*Last updated: 2026-12-01. "Create Jira bug" (D-86) is on main (206952f, deployed, flag off). New on `pro/salesforce-org-context`, UNCOMMITTED: "Browse Jira" (D-87, JIRA_BROWSE_ENABLED, off by default) — pick a Jira project, tick up to 10 tickets, one run each with review on. Not yet tried on real Jira. See journal/2026-12-01.md.*

*Last updated: 2026-11-17. eventrix.tech create-event: D-85 (SCREEN_MODE_ALL_SITES, screen mode for every site, flag off by default) + TD-195 sign-in race fix + extra-attempt fix, all UNCOMMITTED on ui/dashboard; TD-196 open. Best live result so far: reaches the Technical Conferences form and captures it; no event published yet; why attempts 2-4 of run 08-07-06 replayed sign-in onto "/" is unknown (new "[ir] steps:" log line added to find out). Local .env: MAX_DISCOVERY_PAGES=12, SCREEN_MODE_ALL_SITES=true, MAX_IR_ATTEMPTS=6. See journal/2026-11-17.md.*

*Last updated: 2026-11-17. Branch `pro/salesforce-org-context` = origin/main 80fe0ea (fast-forwarded locally, not pushed) + "Create Jira bug" (D-86, JIRA_BUGS_ENABLED, off by default), UNCOMMITTED — the user asked to be asked before commit/push. tsc clean; suite here 2868 passed / 42 failed (same 52 files as untouched branch, container browser setup). Not yet run against real Jira (TD-204). See journal/2026-11-17.md.*

*Last updated: 2026-11-16, latest. D-84 company model (Admins > owner > tester > viewer) built behind PLATFORM_ADMIN_ENABLED, uncommitted; migration platform_admins NOT applied to Supabase yet (needs the user's go). TD-192 fix included. See journal/2026-11-16.md.*

*Last updated: 2026-11-16, latest. ui/dashboard MERGED INTO MAIN at the user's go (production deploy). The new interface (D-79..D-82) plus D-83: the dashboard has no setting (DASHBOARD_ENABLED gone) and a sign-in lands on it. Server vs pre-merge main: only GET /dashboard (7 lines). Rollback = revert the merge commit on main. Open: TD-151 (a first run on a new multi-screen form, e.g. TB Customer Onboarding Wizard, stops after screen 1 Ã¢â‚¬â€ main's pipeline); lower roles' view of the new pages not checked live. See journal/2026-11-16.md.*

*Last updated: 2026-11-16, latest. + D-82 search inside a project (suites, the cases in them, unfiled cases, runs), frontend only. ui/dashboard = origin/main d536a57 backend + the new frontend, incl. D-81 step list on result cards (green up to where a case got, red from its failing step). Local .env now turns on MAX_CONCURRENT_RUNS=2, SALESFORCE_DEEP_DISCOVERY / HOLLOW_PASS_GUARDS / SALESFORCE_API_CHECKS / SEED / CLEANUP / APPROVALS / CUSTOM_LINKS (user's choice; .env is gitignored, defaults in .env.example unchanged). Salesforce run 2026-11-13T10-40-05-865Z-3cb6d6f7 (before those flags) on innovation-inspiration-2209: flows worked, 2 cases failed on their own label-text checks (main's code). See journal/2026-11-13.md.*

*Last updated: 2026-11-13, latest. `ui/dashboard` (pushed) = origin/main 510697d backend byte for byte + the new frontend (dashboard D-79, top-nav layout D-80, in-panel refine TD-187) + GET /dashboard and the health `dashboard` field. The admin-run fixes (TD-188/189) are on local branch fix/admin-signin-order only. See journal/2026-11-13.md.*

*Last updated: 2026-11-13. Branch `ui/dashboard`, still NOT committed: the dashboard (D-79, now ON by default) plus
the top-nav layout (D-80) Ã¢â‚¬â€ one nav row on every page (Dashboard Ã‚Â· New test Ã‚Â· Projects Ã‚Â· History Ã‚Â· Settings),
Projects and Settings as pages, the sidebar and Ã¢ËœÂ° menu folded away; `DASHBOARD_ENABLED=false` gives the old app.
Live Azure is still `main` 88a4b27 (no dashboard). The Hostinger zip on the Desktop predates the landing's
`#/dashboard` links; rebuild it before uploading. Also uncommitted: refine at the case-review gate now confirms
in the panel (TD-187, fixed). UPDATE later 2026-11-13: that work is committed locally (03b52cc, not pushed) and
origin/main e9bae35 is merged in (the branch had been 16 Salesforce commits behind Ã¢â‚¬â€ the "made it worse" report).
TD-188 (a case that logs in after its first click ran signed out) fixed in ir.ts, uncommitted, not yet live-run.
See journal/2026-11-13.md.*

*Last updated: 2026-11-12. Branch `ui/dashboard` = `ui/app-like-landing` (theme.css restyle, pushed for review) +
origin/main `ed59ee1` + an in-app dashboard at `#/dashboard` behind `DASHBOARD_ENABLED` (D-79, read-only, off by
default); landing buttons and `/app` now open `#/dashboard` (home when the flag is off). NOT committed. See
journal/2026-11-12.md.*

*Last updated: 2026-11-06. Branch `redesign/app-ui` (3 commits ahead of main: landing page, top-bar link, theme.css
re-theme). On top of it, NOT committed: the landing page moved out of the app into `landing/` for Hostinger, linked
both ways (buttons Ã¢â€ â€™ Azure app; `LANDING_URL` Ã¢â€ â€™ "Landing page" link in the app, off when unset), D-76. Uncommitted
`public/theme.css` edits are someone else's. Windows-checkout baseline: 2913 passed / 7 failed (all pre-existing,
TD-170 + browser) / 23 skipped, 225 files. See journal/2026-11-06.md.*

*Last updated: 2026-11-04, late. TD-186 (History 500 when a run folder is deleted mid-listing) fixed in its own
PR after #21 (brain update, merged `1c170f2`). Baseline with it: 2919 passed / 1 failed (safeClickBrowser) / 23
skipped, 224 files. See journal/2026-11-04.md.*

*Last updated: 2026-11-04, end of day. **Everything is merged into main** (PRs #16-#20); main is the only
working branch. #19: docs say the `archive` branch is protected, no tag. #20: TD-185 fixed Ã¢â‚¬â€ Playwright scans only
the spec's own folder (`PLAYWRIGHT_TEST_DIR`), so a run folder deleted elsewhere can no longer end a spec before its
first step. Baseline: vitest 2915 passed / 1 failed (safeClickBrowser, needs network) / 23 skipped, 223 files; tsc clean. Open on the user's side: protect `archive`; the Azure settings in `04-tasks.md`.*

*Last updated: 2026-11-04, evening. **main is the only working branch.** Old documents live on the `archive` branch
(read with `git show origin/archive:<path>`); `cleanup/production-ready` is retired and fully contained in main.
PRs #16 (deep discovery D-75 + its docs) and #17 (old docs off main) merged; dead-code chain removed (orgForRun,
fetchRunOrgIds). No tag: the user chose to protect the `archive` branch instead (2026-11-04). See `journal/2026-11-04.md`.*

*Last updated: 2026-11-04. main (PR #12, #13: parallel suite cases D-73 / TD-180, the discovery fixture fix,
the rest of cleanup) merged INTO `pro/salesforce-org-context`; this branch's records renumbered to TD-183,
TD-184, D-74 to avoid main's TD-180 / D-73. PR into main opened from this branch. See journal/2026-11-04.md.*

*Last updated: 2026-11-03, evening. PRs #12 and #13 MERGED and DEPLOYED (live image `97ea0c9`); main's CI green.
Parallel suite cases (D-73, `SUITE_CASE_CONCURRENCY`, default 1) are in main but OFF on Azure until the user sets
them (see `journal/2026-11-03.md`). Earlier the same day:
Corrections verified that day: `cleanup/production-ready` IS committed and pushed (6 commits on main
`8bcc3e4`, no PR). D-72 shared discovery, Jira Phase 1, the Claude provider and the Salesforce login work are
all in main (PR #11, merged 2026-10-28). Live Azure: image `8bcc3e4`, 4 vCPU / 8 GiB, MAX_CONCURRENT_RUNS=1
(set back from 4 on 2026-10-28 14:50, reason unrecorded), PROJECT_DISCOVERY_SHARING on, and `/app/runs` NOT
mounted (artifacts and caches lost on every scale-to-zero). The paragraphs below are older history.*

*Last updated: 2026-11-03. Branch `pro/salesforce-org-context`: TD-183 committed + pushed (`fa5a2b9`);
PRO_STORY_PROMPT (TD-184, D-74) committed + pushed (`b190506`) with the user's OK; no PR.
Baseline: vitest 2841 passed / 3 failed (browser, pre-existing), 212 files. See journal/2026-11-03.md.*

*Last updated: 2026-11-02 (later). Branch `pro/salesforce-org-context` (from `cleanup/production-ready`):
Pro on Salesforce now sends the org scan + screen map to case generation (TD-183). Committed and pushed;
no PR. Baseline: vitest 2822 passed / 3 failed (browser tests, pre-existing), 211 files. See journal.*

*Last updated: 2026-11-02. Repo clean-up on branch `cleanup/production-ready` (from main `8bcc3e4`):
unused code removed, docs restructured (`docs/README.md` index, `docs/archive/`, `docs/guides/`),
README rewritten, settings documented, booleanEnvFlags failure fixed. NOT committed yet Ã¢â‚¬â€ see
`journal/2026-11-02.md`. Everything below this line is older history.*

*Last updated: 2026-10-28 (second merge of main: main's D-61 insights kept, PR #11 conflict-free). main merged into the branch (2142d16, not pushed); shared discovery per project (D-72) built, NOT committed. Earlier, 2026-10-26: Jira Phase 1 (D-71) built, NOT committed. Earlier, 2026-10-22: Claude provider (D-66) committed + pushed (`72127dc`). Pinned `?login` login (D-67) committed + pushed (`a700c1d`). Allow-all-orgs (D-68) committed (`0da6005`); screen/report warning committed (`69dbe17`). Run insights (D-69) committed (`67e5881`). Salesforce post-login fixes (D-70) + D-67 removal built, NOT committed.*

*Last updated: 2026-10-28, run insights (D-61) ported to `main`. See `journal/2026-10-28.md`.*

## 2026-10-28 Ã¢â‚¬â€ on `main`'s line

- Branch `vaibhav/intelligent-edison-l6061z` = `main` (`1fb9dcb`) + the D-61 port: `[insight]` lines and
  `runs/<id>/10-insights.json` behind `EXTENDED_LOGGING` (default off). No pull request yet.
- **Gap:** this brain does not record `main`'s own work from 2026-10-18 to 2026-10-28 (discovery
  Phases 1Ã¢â‚¬â€œ5, TD-154/156, TD-162, Salesforce OAuth D-63, TD-169). Read `DECISIONS.md`/`TECH_DEBT.md`.
- **Baseline on this branch:** `tsc` clean; `vitest` 2663 passed / 2 failed / 23 skipped, 199 files
  (with the browser symlink workaround below, now `-1148 -> -1243`). Same 2 pre-existing failures.
- `vaibhav/determined-dijkstra-0t2ec9` has diverged from `main`: 9 conflicting files and clashing
  D-/TD- numbers. D-61 is the one record that now means the same thing on both.

*The sections below are from 2026-10-13 and describe `vaibhav/determined-dijkstra-0t2ec9`.*

## Branch

`vaibhav/determined-dijkstra-0t2ec9`. Pro (PR #8) is in `main`. Salesforce org login hardening (D-64) is
commit `83bf2bc` on this branch, NOT in `main` (no PR yet). On 2026-10-19 `origin/main` (`b12013f`, 14
commits: screen map D-54, role locators D-55, TD-130..TD-153) was merged INTO this branch; `main` itself
was not touched. Our numbers were moved to avoid clashes: D-54 -> D-56, TD-130/131/132 -> TD-154/155/156 (and moved again on 2026-10-28: our D-56..D-63 -> D-64..D-71, our TD-154..TD-161 -> TD-171..TD-178).

## Shipped (behind flags, default OFF)

- **Pro document intake** Ã¢â‚¬â€ `SPEC_INTAKE_ENABLED`, `DECISIONS.md` D-53. Merged in PR #8.
- **Salesforce org login hardening** Ã¢â‚¬â€ only when "This URL is a Salesforce org" is ticked
  (`SALESFORCE_ENABLED` + `options.targetApp`), D-64. New file `src/stages/salesforceOrgLogin.ts`;
  production guard (scratch/sandbox only, fails closed), `c.salesforce.com` ad block, email-first
  "Log In with Username" switch, 2.5 s one-screen grace, failure reasons from page structure.
  `loginOnPage` still logs in and records the steps the generated spec replays (D-24).
- **Fixed Salesforce login for generated tests** Ã¢â‚¬â€ `SALESFORCE_FIXED_LOGIN` + a ticked run, D-65. Login
  cases with real credentials reuse the recorded login (`swapInRecordedLogin`, `ir.ts`); specs log in
  through one `salesforceLogin()` routine (`generator.ts`). Flag-off specs byte-identical (fixture).
  **Working tree only until the user says commit.** Not yet run against a real org.

- **Claude as a third LLM provider** Ã¢â‚¬â€ `LLM_PROVIDER[_LITE]=claude`, D-66. New `src/llm/claude.ts`
  (official `@anthropic-ai/sdk` 0.137.0, pinned), keys `ANTHROPIC_API_KEY[S]`, model `ANTHROPIC_MODEL[_LITE]`
  (default `claude-opus-5-5`), effort `ANTHROPIC_EFFORT[_LITE]`. Unset = gemini, unchanged. **Working tree
  Committed `72127dc`. Never called for real (mocked SDK + a local fake server only).
- **Pinned `?login` Salesforce login** Ã¢â‚¬â€ `SALESFORCE_LOGIN_PARAM` (with `SALESFORCE_FIXED_LOGIN`), D-67.
  The generated test opens `<loginUrl>?login` and runs one straight-line two-screen login; a wrong page
  stops with the missing screen named. Discovery unchanged. Committed `a700c1d`.
- **Every Salesforce org allowed** Ã¢â‚¬â€ `SALESFORCE_ALLOW_ALL_ORGS`, D-68. `orgRefusal` accepts any Salesforce
  host; non-Salesforce hosts still refused. Committed `0da6005`. Phase A (working tree): the warning also
  shows on the run screen's discovery line and in the HTML report, via `orgWarning(url)` (`69dbe17`).
- **Run insights** Ã¢â‚¬â€ `EXTENDED_LOGGING=true`, D-61 (this branch called it D-69; main's port won, see D-69). `src/insights.ts`: `[insight]` lines for queue, run
  start, stage ms, plan, discovery (per page + site), Pro rules, cases, per-case IR/spec/execute/analysis/
  heal, run end; saved as `runs/<id>/10-insights.json`. No secrets, no page text, no titles, no query
  strings. Committed `67e5881`.
- **Salesforce post-login (D-70)** Ã¢â‚¬â€ on `SALESFORCE_FIXED_LOGIN` + ticked runs: org hosts read as (My Domain
  name, partition, purpose) per Salesforce's URL tables; same org's Lightning host is not "blocked"; a
  post-login "go to login page" step goes to `auth.url` (also on the D-65 swap path); report labels
  "Only checked that login works". Portal refusal says what it is; refusals no longer say "problem on our
  side". **D-67 (`SALESFORCE_LOGIN_PARAM`) removed.** Working tree only until the user says commit.

- **Jira Phase 1 (D-71)** Ã¢â‚¬â€ `JIRA_ENABLED`. "Connect Jira" (OAuth 2.0 3LO, read-only `read:jira-work`) and
  a story key fills the prompt box with title + description. Token in server memory only (TD-178).
  `src/jira/`, `/api/jira/*`. Never run against a real Atlassian site. Working tree only until the user
  says commit.

- **Shared discovery per project (D-72)** Ã¢â‚¬â€ `PROJECT_DISCOVERY_SHARING`. 7 days, per project + URL +
  login, one discovery at a time per key, "Explore the site again". Working tree only.
- **main merged in (2026-10-28, 2142d16)** Ã¢â‚¬â€ our records renumbered D-64..D-71 / TD-171..TD-178.

## Verification baseline

- `npx tsc --noEmit` Ã¢â‚¬â€ clean.
- `npx vitest run` after merging `main` (2026-10-19): **2309 passed, 2 failed, 23 skipped, 171 files**.
  With D-65 (working tree): **2346 passed, 2 failed (same two), 23 skipped, 174 files**.
- 2026-10-21 in a NEW cloud container: **2067 passed, 46 failed, 271 skipped, 175 files** with D-66.
  The SAME 46 fail with no source change: 45 browser tests (this container lacks Playwright 1.49's
  `chromium_headless_shell-1148`) + `booleanEnvFlags`. Not a regression; compare on a machine with browsers.
- 2026-10-22, same cloud container with a local link `chromium_headless_shell-1148 -> -1194` (container
  only, not in the repo) so the browser tests run: **2368 passed, 2 failed (the same two below), 23
  skipped, 176 files** with D-67; with D-68: 2377 passed, same 2 failed, 177 files; with D-69: 2390 passed, same 2 failed; with D-70: 2412 passed, same 2 failed; with D-71 (2026-10-26): 2447 passed, same 2 failed, 181 files.
- 2026-11-04, main + TD-185 (PR #20), browser link now `-1148 -> -1243`: **2915 passed, 1 failed, 23 skipped,
  223 files**; tsc clean. The one failure is `safeClickBrowser` (needs `example.com`; passes in CI).
  `booleanEnvFlags` and `discoveryStrategy` were fixed in #13.
- 2026-11-04 later, main + TD-186: **2919 passed, 1 failed (safeClickBrowser), 23 skipped, 224 files**; tsc clean.
- The 2 failures pre-date all of this: `booleanEnvFlags` (stale RESERVED list) and
  `safeClickBrowser` (needs `example.com`, blocked in the cloud container; passes in CI).
- CI also fails `discoveryStrategy` "shadowAndFrame" on `main` (Chromium-version dependent
  `srcdoc` serialisation) Ã¢â‚¬â€ passes in the cloud container's newer Chromium.
- **Cloud-container caveat:** run vitest with `PLAYWRIGHT_BROWSERS_PATH` pointing at a scratch dir of
  symlinks (`chromium_headless_shell-1148 -> /opt/pw-browsers/chromium_headless_shell-1194`), or ~21
  browser tests fail with "Executable doesn't exist".

## Not yet done

See `04-tasks.md`.


**2026-12-01 (lead):** multi-purpose agent design done; S1 (generic loop + skills) and S8 heal-diff built on their own branches; S2 site map and Record page UI refinement in progress; Salesforce sign-in (D-87) on the prototype branch. Start here: merge the agent branches, run the full suite alone, push.


**2026-12-01 (lead, later):** prototype branch pushed at 9251e83 (sign-in, agent loop, site map, heal check, Agentic testing tab, review fixes). The agent cannot fill forms yet (fileeater looped on Next); the form-fill skill is being built on agent/form-fill. Start here: review and merge it, run fileeater live.


**2026-12-02 (lead):** Sprints 0 and 1 done and pushed (f7f955b). Sprint 2 (one goal box, approved success checks, definite verdicts) in progress on agent/sprint2-any-goal; the builder stalled once and was resumed. Start here: review its report, then review, merge, user test, push.

- 2026-12-14 14:51: round 2, prompt plan, deep DOM and server-error check all built and reviewed, uncommitted. Held-out Northwind shows no gain (2/12, same as baseline); Greenleaf sweep still running. See journal 2026-12-13 Session 8.
