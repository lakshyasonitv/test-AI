# NEWTAB G1 r1 (discovery/new-tab-fix, 1258864..8c9fb65)

Spec cases a-d are covered by tests/newTabRun.test.ts and tests/exploreIdleStop.test.ts; all assert real behaviour (page identity, tab count, step actions, notices, map.stop).
- newTabRun, exploreIdleStop, purchaseGuard: 3 files, 71 tests passed (real Chromium on 127.0.0.1, no model).
- npm run typecheck and web:typecheck: clean.
- Fingerprint 46765c190fe6453b; git diff --stat 344a396 -- skills src/agent empty.
- Offline bench (no .env): exit 0, errors none, agent 46765c190fe6453b (totals: 81 of 81 correct, 0 false passes, 0 unreached).
- Commit message has no attribution; project-brain journal untracked.
- stopRun readers: run.ts:317/340/349 and agent/loop.ts:299 (throws on next turn of a closed session) only; setting it on Close has no other effect.
- Notes (not blocking): the 5 s no-address and 10 s readFacts bounds and the download-failure notice path are untested.

APPROVE
