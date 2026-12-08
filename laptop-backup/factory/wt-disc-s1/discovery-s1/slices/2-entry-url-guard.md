# Slice 2: entry-url-guard and crawler baseline (wave B, parallel with 3 and 4)

**Goal:** close the `*.localhost` SSRF gap on the crawler path, give fixtures a dev-only way in, and re-run today's crawler baseline through the shared scorer, so old and new discovery are compared on one build.

**Covers:** architecture §10, and the Sprint 1 score "compare old and new discovery".

## Files
- `src/stages/hybridDiscovery.ts`:
  - `isPrivateOrLoopbackHost` treats `*.localhost` and `localhost.` as loopback;
  - `isAllowedEntryUrl` lets private or loopback hosts through only when `process.env.RECORDER_ALLOW_PRIVATE_NETWORK === "true"`. The flag is read at call time, not at module load.
- `tests/projectDiscovery.test.ts` and `tests/strategy.test.ts`: keep the pinned refusals. Add the `*.localhost` refusal and the flag allowance (see the check).
- `.factory/discovery-s1/baseline.ts`:
  - entry `http://127.0.0.1:<port>`, with the flag set before the import;
  - score with `scoreAppModel` from `src/explore/score.ts` (slice 1), and delete its local `classify`.

## Interfaces it must honour
`isAllowedEntryUrl(url): {ok, reason?}`, unchanged. `scoreAppModel` from slice 1.

## The one check
One added case in `tests/projectDiscovery.test.ts`:
- `isAllowedEntryUrl("http://greenleaf.localhost:5000/")` → `ok:false`;
- with `RECORDER_ALLOW_PRIVATE_NETWORK=true`, `isAllowedEntryUrl("http://127.0.0.1:5000/")` → `ok:true` (restore the env afterwards).

## Demo outcome
`node --env-file=../test-AI/.env --import tsx .factory/discovery-s1/baseline.ts default` still prints 5/13 screens and 0/18 transitions from the shared scorer, and no longer depends on the `.localhost` gap.

## Must NOT build
- Any change to `guardNetwork` or the recorder.
- Any crawler behaviour change: no menu probing, no template grouping in `hybridDiscovery`. The crawler stays the fallback.
