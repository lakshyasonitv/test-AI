# PRD: stored site model, cases from it, sign-in without you (phases 1-3)

Date: 2026-12-07. Source: `research/site-model-nightly/design.md` sections 2-4 and 6, plus `.factory/site-model/settings.md`.
Branch: `discovery/case-library` in `wt-case-lib`. Code cites are `path:line` in this worktree (commit 344a396).

## Goal

Explore a site once and keep what was found. Each project gets a stored map of its site, one per login. The map survives a restart and grows when you explore again.
From that map you tick the test cases you want and save them to a suite, with no AI and no re-explore. Each saved case is a script you can replay or download.
Those cases then sign in by themselves with a sealed test login, so a replay never asks you to type a password. If the login stops working, the case says "blocked" and tells you what to do. It never just fails.

## Users

- A tester who owns a project and its dev site (today: the user, on sites like sabjimitra).
- A teammate who opens the project later and wants to see the map and run the suite.

## Phase 1: the map stays (no migration)

**You see:** the project page has a "Site map" tab. Restart the app and the map is still there. Press "Explore again" and the tab shows a line like "3 new screens, 1 stale".

- **AC1** After an explore run ends, its map is merged into one site model per project and login. The model is JSON in the existing private Storage bucket (`src/artifactStore.ts:83-104`), at a path holding org, project and login, e.g. `site-models/<orgId>/<projectId>/<login>/current.json`. No table and no migration.
- **AC2** The login is a fixed key, not the free text in `map.role`: "Visitor" (`src/explore/run.ts:199`) maps to `visitor`; "Signed in with the run's test login" (`:270`) and "Signed in by you" (`:297`) map to `signed-in`. A visitor explore never writes into the signed-in model, and the other way round.
- **AC3** Every screen and move gets a content key from its route template, headings and field and button names, reusing the `screenFingerprint` pattern (`src/stages/screens.ts:76-84`). The `s1`/`t1` ids stay and are never renumbered (`src/explore/map.ts:140, 150`). The key is added next to them.
- **AC4** Two explores of an unchanged page give the same content key. A test proves it with two maps whose `s`/`t` numbering differs.
- **AC5** Each screen and move has `firstSeen`, `lastSeen`, `seenCount` and a state, `active` or `stale`.
- **AC6** The model has a revision: a hash of all its screen and move keys. Same keys give the same revision; one key added or removed changes it.
- **AC7** Each explore run folder (map, shots, turns) is uploaded to the bucket the same way other runs are (`src/server/index.ts:487`), so the explore page and its screenshots still open after a restart.
- **AC8** "Explore again" on the project starts an explore seeded from the stored model. Seeding is not plain resume (`src/explore/run.ts:141-147`), which never revisits done screens. The run first re-checks each known active screen (opens its reach), then explores new ground. "Seen again" means `observe()` matched the screen in this run (`src/explore/map.ts:117-133`): it gets a new `lastSeen` and `seenCount + 1`. A new screen is added as `active`. A screen in the model but not matched in a run that finished normally is marked `stale`. A merge never deletes anything. A test shows that a resume-style copy (no re-check) would fail this AC.
- **AC9** A re-explore that stops early (budget, stuck, error, cancel) marks nothing stale.
- **AC10** The "Site map" tab loads the model by project, not by run (today ExploreView loads only from a run, `web/src/pages/agentic/components/ExploreView.tsx:63`). It shows screens grouped by route with fields, buttons, how to reach each one, the screenshot, the last-seen date and a stale mark, and one history line per merge, e.g. "12 Dec: 3 new screens, 1 stale".
- **AC11** With the server restarted and the local `runs/` folder empty, the Site map tab still shows the map and its screenshots, read from the bucket.
- **AC12** A project with no model shows a plain empty state with an "Explore this site" action, not an error.

## Phase 2: cases and scripts from the map (no migration)

**You see:** on the Site map tab press "Suggest cases", tick some, and press "Save to suite". The suite lists them as "Explored: <screen>". "Replay (no AI)" runs them with 0 model calls. You can download one `.spec.ts` or a zip of the suite.

- **AC13** "Suggest cases" reads the project's stored model (not a run id) and runs the pure `suggest()` (`src/explore/suggest.ts:17`). No model call, no browser. A test proves 0 model calls.
- **AC14** Nothing is ticked by default. Only ticked cases are saved. Needed inputs are asked before save. A case that cannot be built shows the reason (the `caseIr` error), not a crash.
- **AC15** "Save to suite" builds each ticked case with `caseIr()` (`src/explore/cases.ts:33`) and stores it through the library (`saveCaseFromIr`, `src/server/library.ts:682`). Nothing has to run first. No new table.
- **AC16** Each saved IR carries an optional `meta.source`: a stable suggestion key (case kind plus screen content keys, not the counter id like `reach:s3`, `src/explore/suggest.ts:33`), the screen key and the model revision. It is declared in the IR schema (`src/schema/ir.ts:115-155`) so it is not stripped. Old IRs without it still parse.
- **AC17** Saving a suggestion whose suggestion key already has a case in the same project adds a new version to that case (the `updateCase` path, `src/server/library.ts:738`). It never makes a duplicate. A different revision alone does not make a new case.
- **AC18** The save picker lists the project's suites, plus "New suite…" (name prefilled "Explored: <site>") and "No suite" (case library answer 2).
- **AC19** When the model came from an explore run, the case keeps that run id as `source_run_id`. The version-1 note names the suggestion and its screens. The case page shows "From explore run …" as a link (case library answers 1 and 4). `saveCaseFromIr` takes an optional source run id; today it writes `null` (`src/server/library.ts:697`).
- **AC20** A saved explored case has `meta.feature` "Explored: <screen>" and a source line saying it was explored, not "Recorded flow" (`src/stages/recorder.ts:138`). Its title stays the suggestion title.
- **AC21** If the path to a case's screen passes a move that commits (an order or payment), the generator refuses it with a plain reason ("replays an earlier order"). The check matches `pathTo` (`src/explore/map.ts:229-241`); today `caseIr` skips it (`src/explore/cases.ts:39-42`). A test covers a path through a commit. A `flow:` case whose own last move commits is still allowed.
- **AC22** "Download suite" returns one zip: one `.spec.ts` per case (the spec `getCaseScript` serves, `src/server/library.ts:533`), a `playwright.config`, and an env example with variable NAMES only. A test opens the zip and finds no secret value.
- **AC23** Replaying a saved explored case makes 0 model calls with `REPLAY_REGROUND` off, its default (`src/stages/replay.ts:95-105`). A test proves it.
- **AC24** A case whose screen is now `stale` shows "check this case" on the suite and case pages. It is not deleted.

## Phase 3: sign-in without you (one migration, written not applied)

**You see:** save the test login once on the project page and press "Run unattended" on the suite: it signs in alone. Change the password on the site and run again: the cases show "blocked: Test login refused. Update it on the project page", not failed.

- **AC25** The project page has a test login form: username and password (no SMS code field: dropped by the user on 2026-12-07). Fields are write-only: after save the page shows only "saved on <date>" with "Replace" and "Remove". No API returns the values.
- **AC26** All of a project's test secrets (username, password and secret test inputs) are sealed together with `secretStore` (`src/server/secretStore.ts`) into the one sealed column of that project's `project_signin` row. No other column or table holds them. They are opened only in memory for a run and reach the Playwright child only as env values (`src/stages/credentials.ts:467-470`), e.g. `TEST_USERNAME`/`TEST_PASSWORD`, which saved steps already reference (`src/explore/run.ts:222-226`).
- **AC27** Secret test inputs (coupon, card) can be saved only on a project marked as a Test site; otherwise the field is refused with a plain reason. A Salesforce project keeps its `salesforce-connection` row and may hold sealed secret inputs in the same sealed column. A replay with a saved value does not ask. An attended replay with no saved value still asks next to the login (case library answer 3, as changed).
- **AC28** The suite page has a "Run unattended" button that calls the existing `/api/replay/unattended` route (`src/server/index.ts:2994`). Today no page calls it.
- **AC29** An unattended replay never opens a prompt and never waits (today it can: `src/server/resolveCredentials.ts:57-68`, 5-minute wait at `src/server/pendingCredentials.ts:24`). Login order: the project's sealed login, then server env vars (unchanged from today), then none. A case that needs sign-in and has no login ends `blocked` + needs attention: "No test login saved for this project." A case that needs a secret input with no saved value ends "blocked, needs input". Cases that need neither run as usual.
- **AC30** Explored cases record their sign-in block: `caseIr` ends the block with a structural check step (the URL has left the login URL, or the password field is gone), and the IR keeps the block's step range in an optional meta field. On an ordinary site, a case whose failing step index falls in that range ends `blocked` with `needsAttention: true`, never `failed`. No page text is read. Today this exists only for Salesforce (`src/stages/executor.ts:663-678`).
- **AC31** A test uses a login form that simply re-renders on a wrong password: the case ends `blocked`. A case that signs in fine and fails later still ends `failed`.
- **AC32** Salesforce projects keep OAuth Connect sign-in unchanged (`src/server/salesforceOAuth.ts`).
- **AC33** When `LLM_KEY_FILE` is not set (`src/server/secretStore.ts:104-108`), saving a test login shows "Sealed logins are not set up on this server", and an unattended case that needs the sealed login ends `blocked` with that reason. Nothing crashes.
- **AC34** One new migration file alters `project_signin`: it adds the `credentials-form` kind to the check (`supabase/migrations/20261201120000_project_signin.sql:27`) and one sealed column. The existing files stay unchanged. A dry-run note lists exactly the files to apply, in order: `20261201120000_project_signin.sql`, `20261203120000_project_test_site.sql`, the new file. It names `20261202120000_project_map.sql` as excluded, so a plain `db push` must not be used. No schedule table. Nothing is applied.
- **AC35** Until the migration is applied, the login form says "not available yet" and unattended runs behave as today.

## Invariants (all phases)

- **AC36** The offline bench stays 81/81 and the agent fingerprint stays `46765c190fe6453b` (`src/bench/cassette.ts:35-46`).
- **AC37** Today's flows keep working: explore, suggest from a run, "Run selected" and replay of explore cases (`src/explore/cases.ts:95-107`), save from a run (`saveCaseFromRun`), library replay and the unattended route. Their tests stay green.
- **AC38** No secret value (test login, secret input, sealed blob, key) appears in logs, events, run files, the site model, the zip or any API response. A test seeds known values and scans all of these.
- **AC39** Tests stub `artifactStore` and Supabase. No test writes to the real bucket or database, and none makes a live model call.

## Out of scope

- The nightly scheduler loop inside the app.
- The GitHub Actions wake-up workflow.
- The schedule table, or any schedule UI.
- The morning note card.
- The optional weekly re-explore.
- Night runs marking screens "may have changed" (drift reporting).
- Copying names-only hints into `project_map_entries` (D-89), and applying the `project_map` migration.
- Export to CI (specs run in GitHub Actions with GitHub secrets).
- Email of any kind.
- Saved signed-in session login (Option 2).
- Test-only login route on dev sites (Option 3).
- Any Azure change: no new env var, no scaling change, no secret in Azure.
- Applying any migration. The user applies it after reading the SQL.
- Site model in database tables. JSON in the bucket only.
- Editing a model by hand, or deleting screens from it.

## Constraints

- No Azure change. The bucket, `secretStore` and the library tables already exist.
- Do not edit the fingerprinted files: `skills/*/SKILL.md`, `src/agent/*.ts`, `src/agent/skills/*.ts` (`src/bench/cassette.ts:35-39`). Any edit there breaks AC36.
- harness-r4 is editing `src/explore/run.ts` (slice 7). Site-model hooks there are one thin call.
- One migration, at the start of phase 3, only after the user sees the SQL.
- Honest statuses: `blocked` + needs attention for sign-in and missing input; `failed` only for the app.

## Open questions

Answered by the user on 2026-12-07:
1. Build order: build now, in parallel with harness-r4. The base is 344a396, fixed for every slice.
2. Salesforce connections survive an app restart in production, so `LLM_KEY_FILE` is set there and sealing works with no Azure change.
3. SMS: on sabjimitra the OTP is shown on the page, so no stored code is needed. The SMS code field is dropped: there is no `smsCode` anywhere.
