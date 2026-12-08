# Fast slice 5: explored IR

Commit 0b248ba on discovery/site-model-b (wt-sm-b). Src +19/-3 (ir.ts, cases.ts, library.ts), tests +85 (tests/exploreCaseIr.test.ts).

- ir.ts: optional meta.source (kind, key, screen, revision, login, secretInput), no signIn.
- cases.ts caseIr: throws "replays an earlier order" when pathTo(map, s.path) has blockedBy (after the needs/expect checks, before steps).
- library.ts saveCaseFromIr: opts.sourceRunId, written to source_run_id when it matches /^[\dT-]+Z-[0-9a-f]{8}$/, else null.

Checks: npm run typecheck clean. exploreCaseIr 4/4, exploreCases 1/1 (unchanged), exploreSuggest 4/4, library 96/96, exploreMap 17/17. Red check: with the guard disabled, 2 AC21 tests fail. Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty. No web files touched (web checks not run). Full suite and bench not run (fast mode).
Notes: test 4 mocks ../src/db.js getServiceClient and projects.assertProjectVisible in its own file (not the library.test.ts store). Unknown path entry id also throws "replays an earlier order" (pathTo returns blockedBy "unknown entry"), per spec.
