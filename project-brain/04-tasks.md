# Open tasks


## Agentic IR (D-89, branch vaibhav/intelligent-edison-l6061z) — test before merge

- [x] Built behind AGENTIC_IR_ENABLED with five stops + run budget; 27 tests; docs; test plan written (2026-12-08).
- [ ] Plan step 1-2 (free): offline checks; flag off shows no `ir_agent` anywhere.
- [x] A/B runner built: `scripts/agenticAb.ts`, 5 NEW sites, fairness + verdicts built in (2026-12-08).
- [ ] USER/TEAM: run it where the AI key is (`node --env-file-if-exists=.env --import tsx scripts/agenticAb.ts --yes --repeats 2`, ~$3-8) and share ab-results/<stamp>/REPORT.md. Not runnable in the cloud session: the user declined to store the key there.
- [ ] Plan step 4: misbehaviour drills (tiny turn/token budget, exhausted run budget, flag typo, each provider).
- [ ] Plan step 5: PR with the flag off only if every pass criterion holds; then a week on in Azure.
- [ ] TD-205: fix the double count of IR calls in its own PR; then correct the pricing document's IR figures.
- [ ] Renumber this branch's D-89 / TD-205: `Lakshya/agentic` uses D-88 (twice), D-89 and TD-205..217 (agree numbers with Lakshya).
- [ ] Tell Lakshya: `laptop-backup/` is committed on `Lakshya/agentic` (no credentials found by scan, but it must not reach main); `migrationSiteModel` test fails in CI on a shallow clone.

## "Browse Jira" (D-87, 2026-12-01)

- [x] Built and tested on `pro/salesforce-org-context` (uncommitted).
- [ ] USER: say "commit" / "push"; merging to main deploys. Then `JIRA_BROWSE_ENABLED=true` to switch it on.
- [ ] One real check against a real Jira project.

*Last updated: 2026-11-17.*

## "Create Jira bug" (D-86, 2026-11-17)

- [x] Built and tested on `pro/salesforce-org-context` (uncommitted).
- [ ] USER: say "commit" / "push" (branch `pro/salesforce-org-context`).
- [ ] USER: in the Atlassian console add `write:jira-work` to the app; then set `JIRA_BUGS_ENABLED=true`.
- [ ] One real check against a real Jira project (Phase 1 sign-in has never been run live either).
- [ ] Later (TD-204): person fields (needs `read:jira-user`), keep the filed-bug record in the database.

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
- [x] ~~Tag `archive-2026-11-04`~~ — dropped (user, 2026-11-04): the `archive` branch is protected in GitHub instead.
- [ ] USER: protect `archive` (Settings → Branches → classic rule `archive`, "Lock branch"). Confirm once done.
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
- [ ] One real Pro run with an empty prompt box; check 01-plan.json follows the story — ask first (costs AI).

## Pro on Salesforce (TD-183, branch `pro/salesforce-org-context`)

- [x] main merged in, renumbered TD-183/TD-184/D-74; merged into main as PR #15 (2026-11-04).
- [ ] One real Pro run on the org to confirm (costs one Azure case-generation call) — ask first.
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

## Azure findings (2026-11-03 snapshot) — user to decide

- [ ] Mount the `runs` volume at `/app/runs` (not mounted in any kept revision).
- [ ] Why MAX_CONCURRENT_RUNS went 4 -> 1 on 2026-10-28 14:50 (activity log).
- [ ] Model auto-upgrade vs the LLM cache key; Log Analytics 0.5 GB cap; unused ACR + storage account; TLS 1.2.


## Repo clean-up (2026-11-02, branch `cleanup/production-ready`)

- [x] Commit (one per step) and push the branch — done (6 commits on `8bcc3e4`, verified 2026-11-03).
- [x] In main: its 6 commits via PR #12, its last commit (`647d41a`) via PR #16. Branch retired 2026-11-04.
- [x] After merge: nothing to change on Azure (no setting was renamed; GEMINI_EMBED_MODEL was never read).
- [ ] CLAUDE.md is 208 lines against its own "under 200" rule (216 before PR #17).

## Shared discovery per project (D-72) + the main merge

- [x] Commit D-72, then push the branch — in main via PR #11 (2026-10-28).
- [x] Turn on in Azure: `PROJECT_DISCOVERY_SHARING=true` — live (2026-11-03 snapshot).
- [x] ~~Update `app.yaml`~~ — obsolete: `app.yaml` moved to the `archive` branch (2026-11-04); the live settings are
      read with `az containerapp show` (see journal 2026-11-03).
- [ ] First real check: two runs of one project, same URL + login — the second should say "Used this
      project's saved discovery". Costs AI money for the plan/case steps — ask first.

## Jira Phase 1 (D-71)

- [x] Commit and push — in main via PR #11.
- [ ] User's first real check: `JIRA_ENABLED=true`, restart, Connect Jira, fetch TBS-1. Free (no AI).
- [ ] Before Azure: add `https://<host>/api/jira/callback` in the Atlassian console + `JIRA_REDIRECT_URL`;
      enable Distribution -> Sharing so other users can connect; TD-178 if more than one replica.
- [ ] Phase 2 (later, needs `write:jira-work` + re-consent): create bug, comment, attach, link.

## Run insights on main (D-61)

- [x] Open a pull request for `vaibhav/intelligent-edison-l6061z` into `main` (merged as PR #10).
- [ ] One real run with `EXTENDED_LOGGING=true` to read a real `10-insights.json`. Costs Gemini — ask first.
- [x] Before any merge of `vaibhav/determined-dijkstra-0t2ec9`: renumber its clashing D-/TD- records and
      take `main`'s `src/insights.ts` (it has the lazy builder and the `scrubRunSecrets` layer).

## Pro document intake (D-53)

- [ ] **One real end-to-end check** with a real document and real Gemini. Everything so far used a
      mocked model. Costs money — ask the user first.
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
- [ ] First real-org run (ask first — costs money, holds the run slot): check TD-171 (does a fresh
      browser get the email-first screen?) on the generated test's first login screenshot.
- [ ] TD-172 — fix the one-screen race in `loginOnPage` for every site (needs its own decision).
- [ ] TD-173 — stop screenshotting login steps in generated tests (username visible). Done for
      fixed-login Salesforce runs (D-65); every other run still does it.
- [ ] If Developer Edition orgs should be testable, widen `classifyOrg` (refused today, by choice).
- [ ] Pro follow-up still waiting on the user: the one-way comparison + quoted warnings brief (B3/B4, 12b).

## Fixed Salesforce login (D-65, plan B)

- [ ] Commit and push (ask first). Then a PR for `83bf2bc` + D-65 when the user asks.
- [ ] First real-org run with `SALESFORCE_FIXED_LOGIN=true` (ask first — costs money): the user's scratch
      org `ruby-data-2200-dev-ed.scratch.my.salesforce.com`, one "Create an Account" case and one
      "Log in with valid credentials" case. Check step 1 lands on Lightning, and TD-171.
- [ ] TD-174 — a test that runs `salesforceOrgLogin.ts` and the spec helper on the same pages.
- [ ] TD-175 — negative login cases on a two-screen login (plan C: why screen 2 was not captured).
- [ ] TD-176 — allow `test.salesforce.com`, check the landed host after login.

## Pre-existing, found or re-confirmed this session

- [ ] `tests/booleanEnvFlags.test.ts` fails: remove `DISCOVERY_LIVE_DOM` and `SALESFORCE_ENABLED`
      from its RESERVED list (both now have readers).
- [ ] `tests/safeClickBrowser.test.ts` "still navigates a REAL href" fails.
- [ ] TD-110 — intermittent tenancy pair-run failure.
- [ ] Playwright browser version mismatch in the cloud container (see `03-progress.md`) — either pin
      the image's browsers or document the symlink workaround in the setup script.
- [ ] `CLAUDE.md` is 216 lines against its own "under 200" rule (AGENTS.md is now a pointer, 2026-11-02)
      (`archive:docs/archive/FINDINGS_2026-09-28.md` §6.3).

## Claude provider (D-66)

- [ ] Commit and push (ask first).
- [ ] One real call with the user's own key (ask first — costs money): set `LLM_PROVIDER=claude` and
      `ANTHROPIC_API_KEY` in `.env` on the laptop, run one small saucedemo run, check
      `08-llm-usage.json` says `claude`. If attempts time out, raise `LLM_TIMEOUT_MS`.
- [ ] Later, only if asked: a UI switch for the provider (needs a new route — platform rule 1).

## Pinned ?login Salesforce login (D-67)

- [x] Commit and push — `a700c1d`.
- [ ] One real run with `SALESFORCE_FIXED_LOGIN=true` + `SALESFORCE_LOGIN_PARAM=true` on the scratch org
      (ask first — costs money). Restart `npm run serve` first.
- [x] `SALESFORCE_ALLOW_ALL_ORGS` (D-68) — committed `0da6005`.
- [x] Production warning on the run screen + HTML report (Phase A) — `69dbe17`.
- [x] Phase B: `[insight]` run logs + `10-insights.json` (D-69) — built, commit when the user says.
- [ ] Insights not yet covered: pages discovery skipped (and why), timing inside discovery's crawl loop
      — need hooks in hybridDiscovery.ts.
- [ ] Turn EXTENDED_LOGGING on for one real run (ask first — costs money) and read 10-insights.json.
- [ ] Separate, found 2026-10-22: text asserts built from hidden labels ("Global Header") and glued
      region text fail after a good login — proposed: ground text asserts against landmark names.
      Needs that run's 04-ir.json to confirm.

## Salesforce post-login (D-70)

- [ ] Commit and push (ask first).
- [ ] One real run on the scratch org (ask first — costs money): expect no false "blocked"; the search case
      compiles past "/"; the homepage case labelled "Only checked that login works".
- [ ] TD-177: show the model the post-login page for a login-URL case (deferred, medium risk).
- [ ] Later option: `?startURL=<path>` on the login (verified by hand to land on Accounts) to start a test on
      its own page.
- Decided 2026-10-22 by the user: app only — no Setup pages, no portals (`my.site.com`).

