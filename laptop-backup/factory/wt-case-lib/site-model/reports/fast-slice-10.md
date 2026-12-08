# Fast slice 10: sealed test login (branch discovery/site-model-c, commit b7efb6c)

Files: src/server/projectSecrets.ts (new, 157), src/server/library.ts (export missingTable), src/server/index.ts (+21: 5 routes), web/src/pages/projects/components/TestLoginCard.tsx (new), web/src/pages/projects/ProjectPage.tsx (+2), tests/projectSecrets.test.ts (new, 10 tests).
Checks: typecheck, web:typecheck, web:build green. projectSecrets 10/10, projectSignIn 30/30, library 96/96. Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
Not run (fast mode): full suite, bench.
Notes: SMS code dropped. Unreadable sealed value (key changed) is treated as empty and replaced on next save. Remove with no key answers 503. GET checks project visibility in the route. Written after the code, not strictly red-first.
