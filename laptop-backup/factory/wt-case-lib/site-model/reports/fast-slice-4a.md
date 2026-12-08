# Fast slice 4a: Explore again, seeding engine

Branch discovery/case-library, one commit "Add seedRun: Explore again re-checks the stored site model".

Files: src/explore/seed.ts (new), src/explore/map.ts (1 line in observe), src/explore/run.ts (1 call + import), src/stages/salesforcePdfTrial.ts (pdfTask.explore.seed enum, PdfRun.seed), tests/exploreSeed.test.ts (new, 7 tests).

Checks: npm run typecheck clean. exploreSeed 7/7, exploreMap 17, exploreCases 1, exploreRewrite 12, exploreRevealed 3, exploreFind 5, agentWander 23, agentWanderG1 2, siteModel 26, siteModelStore 9, all green. Fingerprint 46765c190fe6453b. `git diff --stat 344a396 -- skills src/agent` empty. exploreMap.test.ts unchanged. No web files touched.

Failing tests: none.

Notes:
- Tests use a small local http server (3 link pages, a switchable heading) instead of the Greenleaf fixture, so the "changed page" case can be served; test 7 starts its recording on the same server.
- Full suite, bench and G1 list not run (fast mode, one final review).
- When no plan's page matches the screen (changed page), seedRun observes the first successful walk; later plans only run to find a match.
- Screens past the 80 cap or half the time budget go to seed.unchecked (never stale).
- Edited files are CRLF; edits kept CRLF.
