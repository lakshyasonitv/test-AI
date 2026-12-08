# NEWTAB G2 r1 - Tech Lead (is every line needed?)

Scope: `git diff 1258864..8c9fb65` on discovery/new-tab-fix (7 files, +222/-6).

## Checks
- Fingerprint: `git diff --stat 344a396 -- skills src/agent` is empty. No fingerprinted file touched.
- Tests: tests/newTabRun.test.ts + tests/exploreIdleStop.test.ts: 6/6 pass (vitest, local pages).
- Human recording: adoptPopup body unchanged; the only new line is an early branch `if (s.pdfRun || s.trial) return followNewTab(s, p)`. No agent run means the old path runs as before (test c covers it).
- Scope rule reused, not re-implemented: the inline `prefix` in map.ts addItems became `inScope()`, now shared by addItems and followNewTab. `exploreScope()` reads the existing `engines` map. Both are small and used where needed.
- appendAction reused for the same `navigate` step. No screencast restart (page unchanged). Good.
- The WeakMap is the only new structure, as the spec asked. readFacts waits at most 10 s and clears its timer.
- stopRun readers: src/agent/loop.ts:299 (throws, so the loop ends; the session is closing anyway), run.ts:317/340/349 (all read it as "the person stopped it"), recorderSessions 1004/1068/1070 (writers). Setting it in closeRecording has no other effect.
- StopReason to text: only ExploreCoverage.tsx STOP maps it; the new value was added there.

## Minor notes (not blocking)
- recorderSessions.ts:338 adds a success notice ("...The saved test will open it directly.") that the spec did not ask for. It is one line and useful to the person, so I am keeping it.
- recorderSessions.ts:216 only sets stopRun when trial.status === "running". If someone closes a session while it is "needs_input"/"paused", stopRun stays empty. That loop is not in the idle path, so in practice this is fine.
- followNewTab finally: `if (newTabWaits.get(page) === wait)` protects against two new tabs opening at once. Cheap, and it handles a case that can really happen, so it stays.

No dead code, no unused imports, no copy-paste, no single-use layers beyond what the spec asked for.

APPROVE
