# Product Lead review: architecture and slices, round 1

Inputs read: `prd.md`, `settings.md`, `architecture.md`, slices 1-12. No earlier reviews.
Spot checks in the worktree (read only, commit 344a396): the base constraint is named `project_signin_kind` (`supabase/migrations/20261201120000_project_signin.sql:27`), so the new migration's `drop constraint if exists project_signin_kind` really replaces it. `.env` and `.env.rls` do not exist, so the full suite and the bench stay offline. `ExploreMap.inputs` holds names only (`src/explore/map.ts:85`). Vitest runs `tests/**/*.test.ts` in a node environment only (`vitest.config.ts:7-9`), so there are no web component tests. Two pages start an attended replay: `SuitePage.tsx:85` and `CasePage.tsx:431`.

## What is good

- Every AC1-AC39 is mapped to a slice (architecture section 11), and almost every one has a named test.
- Phase 4 is kept out. No scheduler, schedule table, GitHub Actions, morning card, weekly re-explore, drift report, `project_map_entries` copy, CI export or email in any module or slice.
- The live-system stops hold. Slice 9 writes the SQL and a dry-run note only. Psql is never run (`slices/9-migration-files.md:28`). Every test stubs `artifactStore` and Supabase (architecture 8.1). The bench runs only when `.env` is absent.
- The id rule (architecture section 3) is sound: `contentKey` is a new field, `observe()` numbering is untouched, and no prompt input changes.
- The G1 list (architecture 8.3) has the bench 81/81, the fingerprint line and an empty `git diff -- skills src/agent`. Every slice ends with "Then the full G1 list".

## Rulings asked of the Product Lead

- **AC27 deviation (architecture.md:393).** I accept asking for the secret input on the page where Run is pressed, not inside the run-page prompt. It is still asked at replay (case library answer 3), and the shared prompt stays as it is. It must cover both pages that start a replay, though, and a missing value must be honest. See item 3.
- **AC35 against AC29.** AC35 says unattended runs "behave as today". AC29 says they never prompt. AC29 wins. Before the migration, unattended runs use the env login as today. With no env login they end `blocked`, as architecture.md:395 says. This needs no change.
- **Stale exclusions (architecture 5, rule 6).** Screens outside the run's scope, and screens the re-check could not reach (commit path, no login, past the 80 cap), are not marked stale. This is a stricter reading of AC8, and an honest one. Accepted.

## Items

1. **architecture.md:152 and slices/4-explore-again.md:3.** Remove "or rebase slice 4 onto it". Fix the base once, before slice 1, and keep it for all 12 slices. The base is 344a396 if the user answers "build now" (PRD open question 1). It is harness-r4's final tip if they answer "after". Do not rebase partway through. The G1 fingerprint (architecture.md:444-445) is the base's value, and `git diff --stat <base> -- skills src/agent` must be empty. Why: if only slice 4 is rebased onto harness-r4 S7, the hardcoded `46765c190fe6453b` check stops working in that one slice, which is the slice that sits next to the fingerprinted files. A single fixed base keeps the gate clear in every slice.

2. **architecture.md:433-447 (G1 list), plus slices/2-store-and-merge-on-end.md:51-61 and slices/4-explore-again.md:45-54.** Make "ids not renumbered" an explicit G1 line, the way 81/81 and the fingerprint are. Add: `npx vitest run tests/exploreMap.test.ts tests/siteModel.test.ts`, both green and `tests/exploreMap.test.ts` unchanged from 344a396 (`git diff --quiet 344a396 -- tests/exploreMap.test.ts`). Slices 2 and 4 must also call slice 1's `assertDense(model)` after every merge in their tests. Why: the brief requires the invariants in each slice's done-check. Today the id check lives only inside slice 1's own test list. Slices 2 and 4 are the ones that merge and seed real runs.

3. **architecture.md:312 and :391, slices/11-unattended-sign-in.md:23-25, :47 (test 6).** Make attended replay of a case that needs a secret input honest on every page that starts a replay.
   - (a) Add the same small password input to `CasePage.tsx` (its replay call is at `:431`), not only `SuitePage`.
   - (b) If an attended run gets no saved value and no `secretInputs` value for a case whose steps hold `SECRET_INPUT_REF`, that case ends `blocked`, needs input ("Blocked, needs input: <name>."). Reuse the same `blockedFor` path. It must not run with an empty `TEST_SECRET_INPUT`, which would turn into a false `failed`.
   - (c) Slice 11 test 6 gains that case.
   Why: today `startReplay` never passes `secretInput` (it is only set by explore "Run selected", `src/explore/cases.ts:107`). So without this, a case-page replay of a saved coupon case fails for a reason that is not the app's. That breaks the PRD constraint "`failed` only for the app" (`prd.md:98`) and the "still asks" half of AC27.

4. **architecture.md:254.** Delete "(phase 3 replaces this with the sealed login)". It contradicts R3 (architecture.md:484, "not wired into Explore again in this round"), and no slice builds it. Why: a builder reading section 6 could add sealed-login wiring to Explore again. That is not in the PRD. R3 is the correct reading.

5. **slices/3-site-map-tab.md:23 and :41-49.** Make the history-line text testable. Either:
   - put it in a small node-free file under `web/src/` (for example `web/src/pages/projects/components/siteMapText.ts`) that vitest can import, or
   - have the route return ready-made lines.

   Do not put it in `src/explore/siteModel.ts`: that file uses `node:crypto`, so web code may only import its types (architecture section 9). Unit-test the text in `tests/siteMapRoute.test.ts`: `"12 Dec: 3 new screens, 1 stale"`, the singular "1 new screen", and `seenAgain` shown only when it is above 0. Why: AC10 names that exact line, and the user sees it after every Explore again (`prd.md:19`). Today it is checked only by eye.

6. **Every slice with web work (3, 4, 6, 7, 8, 10, 11).** Add a short "Manual checks for the user" list under "Tests to add", one line per UI-only part of an AC, with steps and the expected result. The user runs these at G5. The factory never runs the app against the real bucket or database to do them. With storage off, the tab only shows the empty state, so a by-eye check would need live storage. The parts are:
   - AC10: grouping, reach, shot, last seen, stale mark (slice 3)
   - AC12: empty state and "Explore this site" (slice 3)
   - AC8: the "Explore again" button (slice 4)
   - AC14: nothing ticked, needs asked before save (slice 6)
   - AC18: the picker lists suites, "New suite…" prefilled, "No suite" (slice 6)
   - AC19: the "From explore run" link (slice 6)
   - AC22: the "Download suite" link (slice 7)
   - AC24: the chips (slice 8)
   - AC25: only "Saved on" with Replace and Remove, fields cleared after save (slice 10)
   - AC28: the "Run unattended" button posts to `/api/replay/unattended` (slice 11)

   Why: there is no web test runner (`vitest.config.ts:7-9`), and adding jsdom or testing-library would be a new dependency. At G5 I must name a proof for every AC. Today only slice 3 mentions a manual check, at :49, and with no list.

7. **slices/11-unattended-sign-in.md:49 (test 7) and slices/2-store-and-merge-on-end.md:51-61.** Remove "the site model JSON from slice 2's fake store" from slice 11's scan. In a replay test no explore runs, so that scan proves nothing. Add an AC38 test to slice 2 instead:
   - set a fake `TEST_PASSWORD` value in `process.env`
   - write a run `map.json` whose sign-in steps use `${env:TEST_PASSWORD}` and whose inputs include a secret input marked `supplied: true`
   - after `exploreEnded`, assert that the stored model JSON and the captured log line hold neither the value nor `supplied: true`

   Why: AC38 lists "the site model" and "logs". The merge (rule 10, architecture.md:220) is the code that could leak into the model, so the scan belongs where the merge runs.

8. **Slice size: slices/4-explore-again.md:19-29 and slices/6-save-to-suite.md:19-32.** Split each slice in two.
   - 4a, the engine: `seed.ts`, the `observe` stamp line, the one line in `run.ts`, the `salesforcePdfTrial.ts` types, and tests 1-6.
   - 4b, the start path: the `index.ts` explore branch, `recorderSessions.ts`, `AgenticPage.tsx`, the "Explore again" button, and test 7.
   - 6a, the server: `siteCases.ts`, the two routes, and tests 1-9.
   - 6b, the web: `ExploreCases` save mode, `SiteMapTab`, the `CasePage` link, and the manual checks from item 6.

   Why: slice 4 touches seven files across engine, server and web, plus a real-browser test, and it is the only slice that touches harness-r4 files. Split, the shared-file part is small and can be reviewed alone. Slice 6 mixes the dedupe and versioning logic (AC17) with a UI rework, and a reviewer should judge the AC17 logic without the UI diff. Keep the other slices as they are.

## Not items (noted for the user, no change asked)

- `TEST_SMS_CODE` is passed to the child, but no step uses it yet (R6, open question 3). It is one line and part of AC25/AC26, so it stays.
- AC32 has no positive test of OAuth Connect. It is covered by "Must NOT" in slices 10 and 11, by the Salesforce-first order in slice 12 test 4, and by the existing tests staying green. That is enough.
- PRD open questions 1-3 are still the user's to answer at the check-in.
- AC36 (`prd.md:69`) names the literal `46765c190fe6453b`. That value is only right if the base is 344a396. If the user answers "after harness-r4" to open question 1, AC36 needs a one-line change to "the fingerprint equals the base's value; this branch adds nothing to the fingerprinted files". This review does not edit the PRD, so the Foreman must put this to the user.

## Verdict

The design is right and stays in scope. The eight items above are small edits to the spec text, plus two slice splits. Every one names its file and line. None of them changes the approach.

REVISE
