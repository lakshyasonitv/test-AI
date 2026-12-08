# Product Lead review: architecture and slices, round 3

Inputs read: `prd.md`, `settings.md`, `architecture.md` (549 lines, "Changes in round 3" at :542-549), slices 4a, 4b, 6a, 6b, 10 in full, a grep over all 14 slices, and my reviews `PL-arch-r1.md` and `PL-arch-r2.md`. Round 3 says nothing else changed, so slices 1, 2, 3, 5, 7, 8, 9, 11 and 12 stand as judged in round 2.
Spot checks in the worktree (read only, 344a396): `startRecording` takes `signInNotice` and pushes it to `s.notices` (`src/server/recorderSessions.ts:112`, `:146`). The explore start answers only `{ recordingId }` (`src/server/index.ts:2754`). `runExplore` makes the engine at `src/explore/run.ts:292`. No test today calls the real `runExplore` (`grep "runExplore(" tests` finds nothing).

## Round-2 items: all four are done

1. Reload safety. Done. Visitor starts once behind a `useRef`, then `history.replaceState` drops `explore/visitor` (architecture.md:254; slice 4b :24). Signed-in keeps its form and one press of Start. Manual line added (slice 4b :54).
2. Seed hand-off tests. Done for route to session to `runExplore`: slice 4b test 2 (:44) and test 3 (:47). One hop is still open. See item 1.
3. `savedCaseId` and `screenState` removed. Done. No hits left in architecture.md or any slice. The suggestions route has no `test_cases` query (slice 6a :28).
4. Slice 10 manual lines. Done: slice 10 :53 (AC35, card "Not available yet"), :54 (AC33, sealing off, form disabled), :55 (AC27, inputs section only with Test site on).

## Checks asked by the brief

- **Every AC has a slice and a proof.** AC1-AC39 map to slices (architecture section 11). Every server part has a named test. Every UI-only part has a manual line. The one weak proof is the `run.ts` seed call in AC8 (item 1).
- **Phase 4 stays out.** No scheduler, schedule table, GitHub Actions, morning card, weekly re-explore, drift report, `project_map_entries` copy, CI export or email in any slice.
- **Live-system stops hold.** Slice 9 writes the SQL and a dry-run note only. Tests stub `artifactStore` and Supabase. Slice 10 must not apply the migration or connect to a database (slice 10 "Must NOT"). Browser tests use local pages only.
- **Invariants in each done-check.** Every slice ends with "Then the full G1 list" (architecture 8.3): 81/81, fingerprint, ids not renumbered, empty `git diff -- skills src/agent`.
- **Slice size.** 14 slices, one concern each. Fine.

## Items

1. **slices/4a-explore-again-engine.md:40-48 (tests), architecture.md:125 (the call).** Add test 7 to `tests/exploreSeed.test.ts`: prove the one line in `runExplore` really seeds.
   - Run the REAL `runExplore` on the local page with `run.seed = seedFrom(model)` and a chooser stub that ends the run at its first turn (the `startRecording` + `resumePdfTrial(s, chooser)` pattern of `tests/agentWander.test.ts:76-85`, with an explore `pdfTask`, is one way).
   - Assert `seedRun` got the same `run.seed` object (`toBe`), exactly once, and that `run.seed.seen` holds the known screen ids after it.
   - Call `runExplore` again on the same `run` (the waiting re-entry path, `src/explore/run.ts:292-300`). Assert `seedRun` is not called a second time.
   - Assert 0 `llm` calls.
   The Architect picks the mechanism. A pass-through `vi.fn(real.seedRun)` mock of `seed.js` works, and so does asserting the stamp alone. Keep it out of the tests that call `seedRun` directly, for example in its own `describe` or file.
   Why: slice 4a tests `seedRun` with a hand-made `env` (:42). Slice 4b test 3 replaces `runExplore` with a spy that resolves at once (:40, :47). So nothing runs the line `await seedRun(page, env, run.seed)`. If it is dropped, passes no seed, or sits outside the `if (!env)` block, every test stays green. Then Explore again quietly becomes a plain explore, or re-seeds mid-run. This is the same gap as round-2 item 2, one hop further. It matters more here: harness-r4 is editing `run.ts` too, so this line is the one most likely to be lost in a merge.

2. **slices/4b-explore-again-start.md:44 (test 2).** Name the key. Change "its options carry the notice" to "`startRecording` got `signInNotice` equal to "No stored site map for this site, so this is a fresh explore."".
   Why: test 3 (:47) feeds the notice in as `signInNotice`. Only the same key in test 2 joins the two tests into one proof that the notice reaches the page. Under any other key, test 2 passes and the person never sees the notice.

## Not items (no change asked)

- **Ruling on `design/save-to-suite.md:82-83`.** The "Stale screen" and "Saved" chips on suggestion rows are cut. No AC asks for them, and round-2 item 3 removed the fields behind them. No slice points to `design/`, and slice 6b (:21) does not build them, so this does not block. The Foreman should have the Designer drop the two chips so no builder reads them later.
- `resumePdfTrial(getRecording(...))` at slice 4b :47 is shown with one argument. `tests/agentWander.test.ts:80` also passes a chooser. `runExplore` is mocked there, so no model can be reached. Leave it to the builder.
- PRD open questions 1-3, and the AC36 fingerprint wording if the base is harness-r4's tip, are still the user's to answer at the check-in (round-1 notes).

## Verdict

Round 2 is fully addressed, and the design stays in scope. Two small test edits remain, both on the Explore again chain: one test for the `run.ts` seed call, and one exact key in an existing test. Neither changes the approach.

REVISE
