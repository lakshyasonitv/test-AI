# NEWTAB G3 (security) review r1 - diff 1258864..8c9fb65

## Checks
- Network guard: guardNetwork (recorderSessions.ts:148) and the demo route are installed on the BrowserContext, so page.goto in followNewTab (:333) goes through the same route handler as any click. No bypass. The popup itself was already in the same context.
- Explore scope: followNewTab reuses the extracted inScope (map.ts:202), the same rule addItems uses; scope taken from the live map via exploreScope (run.ts:286). Out-of-scope address -> notice with host only, no navigate, no step. OK. Goal runs/demo have no scope (same as clicking an in-page link today).
- Secrets: the navigate step records page.url(), identical to the existing human adoptPopup step (:316); nothing new recorded into the site model. Notices: out-of-scope names host only.
- closeRecording stopRun: closeRecording is only reached via a session that getRecording(id, userId, orgId) already scoped; the change adds no new entry point. stopRun readers: loop.ts:299 (throws, run is being closed anyway), run.ts:317/340/349 (reason text only). No other effect.
- Waits/leaks: readFacts wait bounded at 10 s with timer cleared; waitForURL 5 s, goto 30 s; WeakMap entry deleted in finally only if still ours. Popup always closed.
- Tests: tests/newTabRun.test.ts + tests/exploreIdleStop.test.ts, 6/6 pass locally, no network.
- `git diff --stat 344a396 -- skills src/agent`: empty.

## Notes (low, non-blocking)
1. low - recorderSessions.ts:335: the goto failure notice uses the first error line, which in Playwright contains the full URL (query string included). A new-tab address carrying a token would appear in that notice. Notices go only to the session owner and the same URL is already stored in steps on success, so not a new exposure class; consider stripping the query if notices are ever persisted/shared.
2. low - recorderSessions.ts:216: stopRun is set only when trial.status === "running"; a Close while "waiting" still reads correctly via the other paths, fine.

APPROVE
