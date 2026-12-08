# Fast slice 7: Download suite zip (commit fc21c42, branch discovery/site-model-b)

Files: src/server/suiteZip.ts (new, 94 lines), src/server/index.ts (+8, GET /api/suites/:suiteId/download, viewer), web/src/pages/suite/SuitePage.tsx (+1, "Download suite" link), tests/suiteZip.test.ts (new, 116 lines).

Checks: typecheck, web:typecheck, web:build green. suiteZip 5/5, library 96/96, replayReground 8/8. Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.

Notes: suite name for the file name is read with one extra suites.name query (service client) after listSuiteCases, since no exported function returns it; falls back to "suite". Test mocks library.js and db.js, so the real route and Supabase are not exercised (manual check at G5). AC23 test drives real runReplay with runSpec mocked and llm mocked.
