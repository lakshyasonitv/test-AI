# Product Lead review: architecture and slices, round 2

Inputs read: `prd.md`, `settings.md`, `architecture.md` (540 lines, with "Changes in round 2" at :529-540), slices 1, 2, 3, 4a, 4b, 5, 6a, 6b, 7, 8, 9, 10, 11, 12, and my round-1 review `reviews/PL-arch-r1.md`.
Spot check in the worktree (read only, 344a396): `AgenticPage.start` (`web/src/pages/agentic/AgenticPage.tsx:70-82`) does not change the hash after a start, and leaving or reloading the page stops the recording (`:62-68`).

## Round-1 items: all eight are done

1. One fixed base. Done: architecture.md:4, :150, :152, R7 :498, G1 `BASE=` line :441; slice 4a header :3.
2. Ids not renumbered is a G1 line. Done: architecture.md:444-445. `assertDense` is a helper in `tests/siteModelDense.ts` (slice 1 :34). Slices 2 (:53) and 4a (:42) call it after every merge.
3. Attended secret input is honest on both pages. Done: architecture.md:312, :391; slice 11 :23, :26, test 6 :48.
4. "(phase 3 replaces this ...)" is gone. Done: architecture.md:254.
5. History text is testable. Done: `siteMapText.ts` (slice 3 :24), test 5 (:49).
6. Manual check lists. Done in slices 3, 4b, 6b, 7, 8, 10, 11, plus architecture 8.4.
7. AC38 model scan moved to slice 2. Done: slice 2 test 9 (:62); slice 11 test 7 (:50).
8. Slices 4 and 6 split. Done: 4a/4b and 6a/6b. Each is now one concern.

## Checks asked by the brief

- **Every AC has a slice and a proof.** AC1-AC39 map to slices (architecture section 11). Every server-side part has a named test. Every UI-only part has a manual line, except the ones in item 4 below.
- **Phase 4 stays out.** No scheduler, schedule table, GitHub Actions, morning card, weekly re-explore, drift report, `project_map_entries` copy, CI export or email in any slice. I grepped for them.
- **Live-system stops hold.** Slice 9 writes the SQL and a note only, and must not run `psql` or `supabase` (slice 9 :28). Tests stub `artifactStore` and Supabase (architecture 8.1). Browser tests use local pages. The bench runs only when `.env` is absent (:450, :458).
- **Invariants in each done-check.** Every slice ends with "Then the full G1 list". That list has 81/81, the fingerprint, the ids-not-renumbered lines, and an empty `git diff -- skills src/agent`.
- **Slice size.** All 14 slices are one concern each. 4a is the only one that touches harness-r4 files.

## Items

1. **slices/4b-explore-again-start.md:24, architecture.md:254, slices/4b-explore-again-start.md:46.** Make a reload or Back/Forward unable to start a second explore. Preferred fix, which keeps the one press in `prd.md:19`: start on mount as now, then at once replace the hash with `history.replaceState` to `#/agentic/<projectId>`, so the `explore/<login>` part is gone. Signed-in keeps its form, as written. Add a manual line to slice 4b: "after Explore again starts, reload the page; expect no new explore to start." (A second, also acceptable fix is to show the form with `seed` preset for both logins and let the person press Start. That adds one press the PRD does not describe, so the Foreman must put it to the user first.)
   Why: as written, the start is keyed only on the URL `#/agentic/<projectId>/explore/visitor`, and `start()` never changes the hash (`AgenticPage.tsx:70-82`). A reload or Back-then-Forward on that URL first stops the running explore (`:62-68`), then starts a new one that spends model calls. The user did not ask for that.

2. **slices/4b-explore-again-start.md:40-41.** Prove the seed reaches the run. Add two tests:
   - (a) In `tests/exploreAgainRoute.test.ts`, with `startRecording` stubbed: a stored model with the same origin as the start URL -> `startRecording` gets `seed` deep-equal to `seedFrom(model)`. A missing model -> no `seed`, and the response carries the "fresh explore" notice.
   - (b) In a second `describe` of the same file, with different mocks, the REAL `startRecording` runs with the trial runner or browser stubbed underneath: the `seed` option lands on `s.pdfRun.seed`, the object `runExplore` gets as `run.seed`.
   Why: today slice 4b tests only the two refusals. Slice 4a tests `seedRun` with a hand-made `env`, and 4b stubs the start, so nothing proves the hand-off route -> session -> run. That hand-off is what makes Explore again "seeded from the stored model" (AC8, `prd.md:28`). If it broke, Explore again would quietly be a plain explore, and only the G5 manual check could catch it.

3. **architecture.md:260 and slices/6a-save-to-suite-server.md:24, :28.** Remove `savedCaseId` and `screenState` from the suggestions route, and remove the extra `test_cases` query that fills `savedCaseId`.
   Why: slice 6b (:21) never uses them, and no AC asks for them. AC17 dedupe happens at save time on the server (architecture.md:270). If the user later wants a "saved already" mark or stale suggestions hidden, that is a new ask.

4. **slices/10-sealed-test-login.md:50-53.** Add three manual lines under "Manual checks for the user":
   - AC35: before the migration is applied, open a project's Overview as admin. Expect the Test login card to show "Not available yet: the database update for saved test logins is not applied." (the text at architecture.md:310). This is the state at G5 unless the user has applied the SQL, so it is the one check they can always run.
   - AC33: on a server without `LLM_KEY_FILE`, expect "Sealed logins are not set up on this server." and a disabled form.
   - AC27: with the Test site switch off, the secret inputs section is hidden. Turn it on, and the section shows.
   Why: these are UI-only parts of AC27, AC33 and AC35 (architecture.md:310). The server side is tested (slice 10 tests 3-5), but nothing proves the card shows the right text. Round 1 item 6 asked for one line per UI-only part, and at G5 I must name a proof for each.

## Not items (no change asked)

- Slice 9 compares the existing migration files to the literal `344a396` (:39, :45), not to `<base>`. That is correct. Those files must match the original commit whatever the base is, and harness-r4 does not touch `supabase/`.
- The cross-project block "Run one project's cases at a time to use its saved login." (architecture.md:382) is not in the PRD. I accept it: without it, project A's password could be typed into project B's form, which breaks AC26 and AC38. Slice 11 test 6b pins it.
- A visitor run that signs in at a wall merges into `signed-in` (architecture.md:192). That follows AC2: the login is the run's final role.
- PRD open questions 1-3, and the AC36 wording if the base is harness-r4's tip, are still the user's to answer at the check-in (round 1 notes).

## Verdict

Round 1 is fully addressed, and the design stays in scope. Four small edits remain: one reload safety fix, two missing hand-off tests, one bit of unused output, and three manual-check lines. None of them changes the approach.

REVISE
