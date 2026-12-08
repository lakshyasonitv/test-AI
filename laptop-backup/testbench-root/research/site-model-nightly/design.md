# Site model, cases from it, and nightly runs: design proposal

Date: 2026-12-07. Status: proposal only. No code, no migration, nothing run.
Paths: `wt/` = `Documents/testbench/wt-disc-s1` (branch discovery/sprint1). `brain/` = `Documents/testbench/test-AI-recorder-agent/project-brain`.

## In one minute

- **Map:** keep the explore map as one "site model" file per project, in the private Supabase Storage bucket the app already uses. This needs no migration and no Azure change.
- **Cases and scripts:** build cases from that stored model with pure code (no AI, no browser), then save them to the case library as IR. The IR is the script. The `.spec.ts` file is a download made from it.
- **Login at night:** save an encrypted test account once per project. If it stops working, the case shows `blocked` + needs attention and goes in the morning note. It never fails silently.
- **Night trigger:** a small scheduled GitHub workflow wakes the app at night. The app then decides what to run.

## 1. What exists today

- The explorer builds a map of screens, fields, buttons and moves (entries, transitions, frontier). See `wt/src/explore/map.ts:27-44, 75-87`.
- The map is saved **per run only**, as `runs/<runId>/explore/map.json` (`wt/src/explore/run.ts:184, 206-211`). Nothing can answer "what is the map of project P?".
- Explore files are never uploaded to Storage. The upload is called only at `wt/src/server/index.ts:487, 3012, 3126`. On Azure there is no runs volume (`wt/src/artifactStore.ts:4-7`) and the app scales to zero (`wt/.github/workflows/deploy.yml:105`), so a restart loses the map.
- Cases come from the map with zero AI: `suggest(map)` builds the list, then `caseIr()` turns each case into IR (`wt/src/explore/suggest.ts:17`; `wt/src/explore/cases.ts:33-72`). They are kept in `cases.json` for each run, which is overwritten every time (`wt/src/explore/cases.ts:102`).
- (corrected) **An explored case can already reach the case library, but only after it has run.** "Run selected" makes a normal replay run (`wt/src/explore/cases.ts:105-107`), which writes `runs/<runId>/cases/case-N/04-ir.json` (`wt/src/stages/replay.ts:233-234, 291-292`). The run page shows "Save case" on every case card (`wt/web/src/pages/run/RunPage.tsx:227-229`; `wt/web/src/pages/run/components/CaseCard.tsx:122-128`). That calls the existing `POST /api/runs/:runId/cases/:caseId/save` → `saveCaseFromRun`, which reads that file (`wt/src/server/index.ts:2612-2633`; `wt/src/server/library.ts:610-675`). What is missing is saving **without** a run first, plus the source key.
- IR replays with 0 model calls (`wt/src/stages/replay.ts:14-36`; (corrected) unless `REPLAY_REGROUND=true`, which is off by default and spends a grounding walk, `wt/src/stages/replay.ts:95-105`) and renders as a standalone Playwright test (`wt/src/stages/generator.ts:1611-1786`). Each case already has a "Download .spec.ts" button (`wt/web/src/pages/case/components/ScriptTab.tsx:65-80`).
- Saved steps hold only `${env:...}` references for logins and secret inputs, never values (`wt/src/explore/run.ts:222-226`; `wt/src/explore/cases.ts:56`; `wt/src/stages/credentials.ts:458-462`).
- An unattended replay route exists, but nothing calls it. For ordinary sites it reads the login only from server-wide env vars (`wt/src/server/index.ts:2994, 3170-3174`; `wt/src/server/resolveCredentials.ts:57-59`). It loads library cases only (`wt/src/server/library.ts:1025-1065`), so it cannot run explore cases.
- AES-256-GCM sealing exists (`wt/src/server/secretStore.ts:1-24`). Today only Salesforce refresh tokens and org LLM keys use it (`wt/src/server/salesforceOAuth.ts:318`).

## 2. Store the site as a mental map

### Where it lives

**Recommended now: a JSON "site model" per project, in the private Storage bucket.**
- Path idea: `site-models/<orgId>/<projectId>/<login>/current.json`, plus `revisions/<rev>.json`.
- The bucket already exists. It is private and created on demand (`wt/src/artifactStore.ts:83-104`). It is on by default whenever the database is on (`wt/src/artifactStore.ts:20-24`).
- **No migration and no Azure change.**
- This fits the recorded decision "Supabase tables later, the shape isn't settled" (`brain/02-decisions.md:264, 268`). A JSON file can change shape freely.
- Also upload each explore run folder (map, shots, turns), the same way other runs are uploaded, so the evidence survives a restart.

**Later, optional: copy the names-only hints into `project_map_entries` (D-89).**
- It already has merging, first/last seen dates and stale/deleted states (`wt/src/kb/projectMap.ts:271-351`).
- Its migration is not applied (`brain/04-tasks.md:46`).
- By its own rule it holds names only, never css (`wt/supabase/migrations/20261202120000_project_map.sql:13`). So it cannot hold the replay steps that `caseIr` needs (`wt/src/explore/cases.ts:43-49`).
- Use it for search and hints only, and only after your yes.

**Not reused: the D-72 crawl cache.** It sits on local disk, keeps a 7-day TTL, and stores a different shape (the AppModel) (`wt/src/kb/cache.ts:9`; `wt/src/kb/projectDiscovery.ts:23`).

### What has to change in the map

- **Stable ids from content.** Today ids are counters (`s1`, `t1`; `wt/src/explore/map.ts:140, 150`). A new explore renumbers everything, so a case id like `reach:s3` (`wt/src/explore/suggest.ts:33`) points somewhere else next time. Instead, build the key from the route template, the headings and the field and button names. `observe()` already matches screens on these (`wt/src/explore/map.ts:120-133`). (corrected: missed code) A content-hash screen key already exists. `screenFingerprint` hashes the page key, title, tab and labels into a 12-character key, and `sameScreen`/`matchingScreenIndex` do the loose matching (`wt/src/stages/screens.ts:76-84, 103-110, 128-150`). Reuse that pattern instead of writing a new one.
- **Seen dates.** Each screen and move gets `firstSeen`, `lastSeen`, `seenCount` and `active`/`stale`. (corrected) `wt/src/stages/screenMap.ts:85-122` has only `seen` + `lastSeen`, and it drops old screens by TTL. It has no `firstSeen` and no stale state. The full first/last-seen + active/stale/deleted merge is in `wt/src/kb/projectMap.ts:271-351`.
- **One model per login.** "Visitor" and "test account" see different sites, as decided for D-72 (`brain/02-decisions.md:84`). Today the role is only a free text label (`wt/src/explore/run.ts:199, 270`).
- **A revision id.** This is a hash of all screen and move keys. Every saved case records the revision it came from.

### Refresh when the site changes

- **"Explore again" button.** It starts an explore seeded with the current model, the way resume works today (`wt/src/explore/run.ts:141-147`), then merges the result:
  - a screen seen again gets a new last-seen date;
  - a new screen is added;
  - a screen missing from a full re-explore is marked `stale`, never deleted silently.
- **Night runs report drift, at zero AI cost.** When a nightly case fails because a button or field is gone, its screen is marked "may have changed". The morning note then suggests "Explore again".
- **Optional weekly re-explore.** It uses a small budget, costs AI calls, and is off by default for each project.
- **Stale cases are flagged, not deleted.** A case built on a stale screen shows "check this case".

### How a person views it

- A **"Site map" tab** on the project page. It reuses ExploreView, but loads by project instead of by run. Today ExploreView loads a map only from a live run's poll (`wt/web/src/pages/agentic/components/ExploreView.tsx:63`).
- It shows screens grouped by route: fields, buttons, how to reach each one, the screenshot, the last-seen date and stale marks.
- It shows a short history, such as "12 Dec: 3 new screens, 1 stale".

## 3. Test cases and scripts from the map

### What "script" means here

There are two forms, built from one source:
1. **IR**: the steps as JSON. It replays through `generateSpec` and `runSpec` with 0 model calls (`wt/src/stages/replay.ts:14-36, 377`). This is what Testbench runs at night.
2. **A Playwright `.spec.ts` file**: a fixed rendering of the IR (`wt/src/stages/generator.ts:1611-1786`). It runs on its own and reads logins from `process.env` (`wt/src/stages/generator.ts:28-39`). It is for people who want to run tests in their own CI.

**Recommendation:** store the IR only, as the single source. Make the `.spec.ts` on demand, which the library already does (`wt/src/server/library.ts:533-597`). Two stored copies would drift apart.
(corrected) The library already stores both. On save, `saveCaseFromIr`/`saveCaseFromRun` pre-render the spec into `test_case_versions.spec` (`wt/src/server/library.ts:60-67, 666, 710`; migration `20260906113330_add_spec_to_test_case_versions.sql`). `getCaseScript` serves that stored copy first and regenerates only when it is missing (`library.ts:592-594`). They cannot drift, because the spec is derived per version and the generator is deterministic. A hand-written script override (`SCRIPT_OVERRIDE_ENABLED`, off by default) is a deliberate second source, and replay runs it instead of the IR (`library.ts:1097-1099`; `wt/src/stages/replay.ts:239`). So the new work stores nothing extra: just call `saveCaseFromIr`.

### Flow (no re-explore, no AI)

1. **Suggest.** Open the project and press "Suggest cases". The server loads the project's site model (not a run id) and runs `suggest()`, which is pure code (`wt/src/explore/suggest.ts:1, 17`).
2. **Pick.** You tick the cases you want (nothing is auto-picked) and fill any inputs.
3. **Save.** "Save to suite" runs `caseIr()` and then `saveCaseFromIr()` for each case (`wt/src/explore/cases.ts:33`; `wt/src/server/library.ts:682-715`).
   - `saveCaseFromIr` already exists. Only a new route is needed to connect the two.
   - Nothing has to run first.
   - No migration: the library tables already exist.
4. **Source key.** Each saved case carries the key of its screen plus the model revision, in a new optional `meta.source` field in the IR schema (`wt/src/schema/ir.ts:115-155`). IR is stored as jsonb, so this needs no migration. Generating again updates the matching case as a new version instead of making a duplicate.
5. **Download.** The per-case `.spec.ts` already exists. Add a "Download suite" zip: the specs, a `playwright.config`, and an env example that lists variable **names** only.

### Fixes needed along the way

- **Labels.** Saved cases say "Recorded flow" today (`wt/src/stages/recorder.ts:138`). They should say "Explored: <screen>". (corrected) To be exact: `meta.feature` is "Recorded flow" and `meta.sourcePrompt` is "Recorded in the browser on …". The title is already the suggestion's title, because `caseIr` passes `s.title` (`wt/src/explore/cases.ts:72`). Only the feature and source lines need a new value.
- **Path safety.** The path to a screen replays earlier moves without checking for commits (`wt/src/explore/cases.ts:39-42`). `map.pathTo` does check (`wt/src/explore/map.ts:229-241`). A case must never re-submit an earlier order, so the generator should refuse or flag such paths. (corrected: missed code) A replay-time backstop already exists: `replayPurchaseStep` blocks a saved test's order step on any site that is not a sandbox or the project's Test site (`wt/src/stages/replay.ts:256-270`; `wt/src/agent/purchaseGuard.ts:272-297`). On a Test-site project that backstop is off by design, so the generator check is still needed there.
- **Decision timing.** The brain keeps cases as run files "until the regression phase" (`brain/02-decisions.md:272`). Nightly runs **are** the regression phase, so now is the time. A separate case-library session was already proposed for this (`brain/journal/2026-12-07.md:27-28`). (corrected) It was also **started**: session local_9ee0bdd0, worktree `wt-case-lib`, branch `discovery/case-library` (`brain/journal/2026-12-07.md:31`). On 2026-12-07 it had no commits beyond 344a396. Phase 2 should be that work, not a second copy of it.

## 4. Nightly runs without typing credentials

### Rules for every option

- **References only.** Saved tests keep only `${env:...}` references. Real values go only to the Playwright child process (`wt/src/stages/credentials.ts:467-470`) and are scrubbed from logs and events (`wt/src/runSecrets.ts:105-111`).
- **Unattended means nobody is asked.** Today, when the env vars are missing, an unattended run still opens a prompt and waits 5 minutes (`wt/src/server/resolveCredentials.ts:57-68`; `wt/src/server/pendingCredentials.ts:24-28` (corrected: the 5-minute default is at :24, and :27 reads the `CREDENTIAL_WAIT_MS` override)). That has to change.
- **A failed sign-in is `blocked` + needs attention, never `failed`.** That is the decision in `brain/02-decisions.md:144-147`. Today the code does this only for Salesforce (`wt/src/stages/executor.ts:664-679`). On an ordinary site a refused login ends as `failed`. Extend the check to ordinary sites by structure, not by text: the step that failed is inside the sign-in block.
- **The morning note** lists every blocked case with one plain reason and the one thing to do.

### Option 1: encrypted test account per project ("credentials-form")

- **How it works.** The server seals the test username and password with `secretStore` and stores them. At night it opens them in memory and passes them in as `TEST_USERNAME`/`TEST_PASSWORD`. The saved steps already use exactly these references (`wt/src/explore/run.ts:222-226`).
- **You do once.** Type the test login on the project page. For sites that sign in by SMS, also save a fixed code (see Question 4).
- **When it stops working.** If the password changes or the account is locked, the case shows `blocked`: "Test login refused. Update it on the project page."
- **Security.**
  - The field is write-only and never shown back.
  - The key is kept outside the database, which is allowed (`brain/02-decisions.md:131-133`).
  - Use a dedicated test user, never a real person's account.
- **Storage.**
  - Best: extend the not-yet-applied `project_signin` migration with a `credentials-form` kind and a sealed column. Today the check allows only `salesforce-connection` (`wt/supabase/migrations/20261201120000_project_signin.sql:27`). That is one migration, and it needs your yes.
  - Fallback with no migration: a sealed file in the private bucket.
- **Key.** Sealing needs `LLM_KEY_FILE` (`wt/src/server/secretStore.ts:104-108`). See Question 1.

### Option 2: saved signed-in session

- **How it works.** You sign in once through the existing hand-off. The server saves the cookies and storage, sealed. Night runs start inside that session.
- **You do once.** Sign in by hand. This works for SSO, SMS and MFA sites.
- **When it stops working.** Sessions die after hours or weeks. When a run lands on the login page, the case shows `blocked`: "Session expired. Sign in again." You repeat this often.
- **Security.** A saved session is a live token. Earlier decisions rejected saving it because Playwright drops session storage and the token was written under `runs/` (`wt/DECISIONS.md:552-555, 1987-1989`). If built, it must be sealed, kept outside `runs/`, and must capture session storage too.

### Option 3: test-only login route on your own dev sites ("test-login-endpoint")

- **How it works.** Each dev site gets a test-only route. It takes a long token and signs in the test user. Testbench keeps the token sealed. This also gets past SMS walls, which are a person-only wall today (`brain/02-decisions.md:224-227`).
- **You do once.** Add the route to each app and paste the token.
- **When it stops working.** If the token is rotated, the case shows `blocked` with a note.
- **Security.** The route must never exist in production. This is the biggest risk: a test route that leaks to production. It also needs code in every app you test, so it is the least general option.

### Option 4: org connection (OAuth), like the Salesforce binding

- **How it works.** This is already built for Salesforce. A sealed refresh token is restored and refreshed only inside the server (`wt/src/server/salesforceOAuth.ts:309-405`; `brain/02-decisions.md:161-162`).
- **You do once.** Press "Connect" and approve.
- **When it stops working.** It already gives `blocked` + needs attention (`wt/src/stages/replay.ts:241-253, 350-361`).
- **Limit.** It only covers apps that offer an OAuth login, so it covers Salesforce but not your other dev sites. Its migration is still unapplied (`brain/04-tasks.md:56`).

**Not recommended:** server-wide `TEST_USERNAME`/`TEST_PASSWORD` on Azure (`wt/src/server/resolveCredentials.ts:57-59`). That would be one login for every project, and it is an Azure change.

### Recommendation: Option 1, plus Option 4 for Salesforce projects

- It follows the recorded build order: Salesforce first, then credentials + TOTP (`brain/02-decisions.md:144-147`).
- It does not expire on its own, so there are no daily chores.
- Saved tests need no change, because `map.signIn` already holds the references.
- It is general: it works on any username/password site.
- For SMS-login sites, it works if the dev site accepts a fixed code for a test number. If not, add Option 2 for those sites only.

**Secret test inputs (coupon, card).** By design these are asked again on every run (`brain/02-decisions.md:277`; `wt/src/explore/cases.ts:77`). At night nobody can answer, and the unattended route passes no secret input (`wt/src/server/index.ts:3186`). Either seal them per project too, or skip those cases at night as "needs input". See Question 3.

## 5. What runs it at night

**Key fact:** Azure runs the app with `minReplicas 0` (`wt/.github/workflows/deploy.yml:105`). At night the container is asleep, so a timer inside the app never fires by itself. Something outside has to wake it. None of the options below needs an Azure change.

- **A. Recommended: a GitHub Actions schedule plus a scheduler inside the app.**
  - A scheduled workflow pings `/api/health` (`wt/src/server/index.ts:909`) to wake the app. It keeps pinging every few minutes while a night run is busy, so the app is not scaled back down mid-run.
  - Inside the app, a scheduler loop like the retention timer (`wt/src/server/retention.ts:64-72`) reads each project's schedule and calls the replay logic directly.
  - No user token is needed, and the Salesforce refresh stays inside the server (`brain/02-decisions.md:161-162`).
  - (corrected: missing detail) "The replay logic" is not a callable function today. `startReplay` is a request handler that reads the user, organisation and role from `req` (`wt/src/server/index.ts:3027-3186`). `loadCasesForReplay` proves project visibility for a **user** (`wt/src/server/library.ts:1025-1066`). The scheduler needs that core pulled out, with a service identity per project (organisation + project, `started_by` = the schedule's owner). The existing `/api/replay/unattended` route needs a tester session (`index.ts:2994`), so the GitHub workflow cannot call it without a stored user token.
  - (corrected: missed code) The project's **Test site** switch is kept only in memory until migration `20261203120000_project_test_site.sql` is applied (`wt/src/kb/projectMap.ts:606-641`; TECH_DEBT TD-216). A night run starts on a cold container, so the switch is off. Every saved case that places an order on a dev site would then come out `blocked` by the replay purchase guard (`wt/src/stages/replay.ts:256-270`). Nightly order flows need that migration applied too.
- **B. Supabase `pg_cron` + `pg_net` calling a "tick" route.**
  - Reliable, and it runs inside Supabase.
  - It needs extensions turned on (a database change, so your yes) and a token for the route.
- **C. Exported `.spec` files run in GitHub Actions, with logins kept as GitHub secrets.**
  - No Testbench server is involved at night.
  - But results don't show in Testbench, there is no blocked/needs-attention, and the secrets live in GitHub.
  - Good later as an "export to CI" extra.
- **D. A timer inside the app only.** Rejected, because the app is asleep at night.

**Details for A:**
- **Schedule.** One small schedule row per project: time, time zone, suite, on/off. This is a per-project gate in Supabase, not an env flag (`brain/02-decisions.md:135-136`). It needs a migration and your yes.
- **No double runs.** Each night's run is claimed once with a database update, so two containers can never both start it. The server is built for one replica (`wt/DECISIONS.md:847-850`).
- **One project at a time,** inside the normal run limit.
- **Timing.** GitHub cron can start a few minutes late. That is fine for a nightly run.
- **Morning note.** A card on the project page, for example "Last night: 14 passed, 1 failed, 2 blocked (login refused)". Each blocked line says what to do. Email can come later.

## 6. Plan

**Phase 1: the map stays (no migration)**
- Upload explore run folders.
- Save the per-project site model with content keys, seen dates and a revision.
- "Explore again" merges into the model.
- **You see:** a "Site map" tab on the project page. Restart the app and the map is still there. Explore again and you see "3 new screens, 1 stale".

**Phase 2: cases and scripts from the map (no migration)**
- Suggest from the project's model, tick, and "Save to suite" with a source key.
- Fix the labels and path safety.
- Add the suite zip download.
- Suggested home: the case-library session that was already proposed.
- **You see:** a suite of saved cases. "Replay (no AI)" runs with 0 model calls. You can download one `.spec.ts` or a zip of the suite.

**Phase 3: sign-in without you (one migration, your yes)**
- A sealed `credentials-form` login per project.
- Unattended runs never prompt.
- A refused ordinary login becomes `blocked` + needs attention.
- **You see:** save the test login once and press "Run unattended": it signs in alone. Change the password: cases show "blocked: login refused", not a silent fail.

**Phase 4: every night (schedule table with your yes, plus one workflow file)**
- A schedule per project, the wake-up workflow, claim-once runs and the morning note.
- **You see:** set "every night at 02:00". The next morning the project page shows last night's result and what needs you.

**Done means shown working end to end on a real dev site** (`brain/02-decisions.md:169`).

## 7. Questions for you

1. **Do your Salesforce connections survive an app restart in production?** If yes, `LLM_KEY_FILE` is already set and sealing works with no Azure change (`wt/src/server/salesforceOAuth.ts:27-28, 314`). *Recommended:* check once. If they don't survive, use Supabase Vault for the key (a Supabase change, your yes) instead of touching Azure.
2. **May we apply one "nightly" migration after you see the SQL?** It would apply `project_signin` with the new `credentials-form` kind and a sealed column, and add the schedule table. *Recommended:* yes, at the start of Phase 3. (corrected) Also apply the already-written `20261203120000_project_test_site.sql`. Without it, the Test site switch is lost on every cold start, and nightly order cases are blocked (TD-216).
3. **Coupons and other secret inputs at night: seal them per project, or skip those cases at night as "needs input"?** *Recommended:* seal them, test-site values only. This amends `brain/02-decisions.md:277`.
4. **SMS-login dev sites (for example sabjimitra): can the dev site accept a fixed code for a test phone number?** *Recommended:* yes, saved as part of the sealed test account. If not, use a saved session (Option 2) for that site only.
5. **May we add a scheduled GitHub workflow that wakes the app at night?** *Recommended:* yes (option A). The alternative is Supabase `pg_cron`, which needs a database change.
