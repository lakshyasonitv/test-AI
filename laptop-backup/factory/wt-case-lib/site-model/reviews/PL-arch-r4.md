# Product Lead re-check: architecture and slices, round 4

Scope: only the two items from `PL-arch-r3.md`.

## Round-3 items

1. Test 7 for the `run.ts` seed call. Done. It is in `slices/4a-explore-again-engine.md:49-57`. It runs the real `runExplore` in its own `describe`, with a pass-through `vi.fn(real.seedRun)` mock. It asserts one call with `run.seed` (`toBe`), checks `seed.seen` in the run map, then calls `runExplore` again and checks there is still one call, with 0 `llm` calls. It is listed in `architecture.md:423` and in the round-4 change note (:550).
2. The exact `signInNotice` key in slice 4b test 2. Done. `slices/4b-explore-again-start.md:44` now names `signInNotice` and the exact notice text, and links it to test 3 (:47). The route edit at :22 uses the same key. The change is also in `architecture.md:424`.

## Note (no change asked)

- Re-entry check in test 7 (4a :55): `stopRun` is still set, so the second `runExplore` may return before it reaches the `if (!env)` block. If so, "still 1 call" does not fully prove the call sits inside that block. The main assertion (one call with the same seed object) still guards against the line being dropped, which was the merge risk. The builder can confirm the order in `run.ts:291-300` when writing the test.

## Verdict

Both round-3 items are done, and nothing is broken.

APPROVE
