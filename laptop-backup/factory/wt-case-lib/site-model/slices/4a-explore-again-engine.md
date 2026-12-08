# Slice 4a: Explore again, the engine (seeded explore)

- Phase 1. After slice 3. With slice 4b, this replaces round 1's slice 4. The ONLY slice that edits `src/explore/run.ts` and `src/stages/salesforcePdfTrial.ts`, both shared with harness-r4. The base is fixed once, before slice 1 (architecture section 4, Order). Do not rebase this slice on its own.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture sections 3 (id rule), 4 ("The one call", "What seedRun does", merge points), 5 (rule 0, S). PRD AC8.

## Goal

`seedRun` copies the stored model into a fresh explore run and first re-checks each known active screen (no model call); then the agent explores new ground as today. On merge, re-checked screens are "seen again", new screens are added, and in a run that finished normally the unmatched screens become stale. No route and no button yet (slice 4b).

## Visible outcome

`npx vitest run tests/exploreSeed.test.ts` shows a seeded run re-checking three known screens with 0 model calls, the "would fail" case where a copy without the re-check marks them stale, and the real `runExplore` calling `seedRun` once with the run's seed.

## ACs covered

AC8 (engine part). (AC9 is already enforced by the merge from slice 1; this slice's browser test also checks it once.)

## Files you may touch

- EDIT `src/explore/map.ts`: in `observe()`, one line just before `map.current = entry.id` (`:174`): `if (map.seed && !map.seed.seen.includes(entry.id)) map.seed.seen.push(entry.id);`. Nothing else.
- NEW `src/explore/seed.ts`: `export async function seedRun(page: Page, env: ExploreEnv & { login?: { username: string; password: string } }, seed?: SiteSeed): Promise<void>` exactly as architecture section 4 "What seedRun does". Imports only exported functions (`pathTo`, `observe`, `attemptPlans`, `settlePage`, `runStepLive`, `readFacts`, `maskedShot`, `loginOnPage`, `verifySession`). Caps: 80 screens, half of `map.budget.minutes`.
- EDIT `src/explore/run.ts`: the one call after `makeEngine` in `runExplore` (`:292`) plus its import. Nothing else.
- EDIT `src/stages/salesforcePdfTrial.ts`: `pdfTask.explore.seed: z.enum(["visitor", "signed-in"]).optional()` (`:35-42`); `PdfRun.seed?: SiteSeed` (server-only, never parsed from a body).
- NEW `tests/exploreSeed.test.ts`.

## Interfaces you must honour

- Section 3 rule: `observe()` numbering unchanged; the stamp is inert when `map.seed` is absent (a fresh run's `map.json` is byte-identical to today).
- `seedRun` never walks a path that `pathTo` blocks (commits), and never signs in with anything but `env.login`.
- `PdfRun.seed` is set only by server code (slice 4b); the zod schema has no `map` field.

## Must NOT

- Edit `src/server/**` or any web file (slice 4b).
- Edit `src/agent/**` (including `src/agent/skills/explore.ts`), `skills/**`, `src/bench/**`, `src/llm/**`.
- Change `wrap()`, `rewrite()`, `resumeMap()`, `makeEngine()` or any other line of `run.ts`.
- Give explore a model call during the re-check.

## Tests to add (`tests/exploreSeed.test.ts`)

Use a local site (the Greenleaf fixture server `src/bench/sites/greenleaf/server.js` via `listen` from `src/bench/sites/kit.js`, as `tests/exploreCases.test.ts` does, read-only imports) and a real Chromium page. Tests 1-6 call `seedRun` directly with a hand-made `env` (no agent loop, no model). Test 7 runs the real `runExplore`. After every `mergeRun` in this file, call `assertDense(model)` from `tests/siteModelDense.ts` (slice 1).
1. AC8: a model with three active screens reachable by link; `seedRun` stamps all three in `map.seed.seen`, makes 0 `llm` calls (`vi.mock("../src/llm/client.js")`), and after `mergeRun` with `stop: "complete"` all three are `seenCount 2` and `active`.
2. AC8 "would fail": the same model copied into the run map WITHOUT the re-check (resume-style: copy, no walk) and merged with `stop: "complete"`: the three screens come out `stale`. Assert this, so the test shows why the re-check is needed.
3. A screen whose page changed (serve a variant with another heading): the old screen goes `stale`, a new screen is added.
4. A screen whose path repeats a commit (`transitions[k].commits = true` on its chain) is never walked (count `page.goto` calls via a spy) and lands in `unchecked`; after a complete merge it is still `active`.
5. A `requiresSignIn` screen with no `env.login` -> `unchecked`.
6. The `observe` stamp: with `map.seed` absent, `observe` leaves the map with no `seed` key (fresh runs unchanged).
7. The one call in `runExplore` really seeds (AC8). Put it in its own `describe("runExplore calls seedRun")`.
   - Mechanism: mock `seed.js` once for the file as a pass-through, `vi.mock("../src/explore/seed.js", async (importOriginal) => { const real = await importOriginal<typeof import("../src/explore/seed.js")>(); return { ...real, seedRun: vi.fn(real.seedRun) }; })`. Tests 1-6 still run the real `seedRun` through it. Test 7 starts with `vi.mocked(seedRun).mockClear()`.
   - Start the run as `tests/agentWander.test.ts:54-85` does (read-only imports from `src/server/recorderSessions.ts`; `RECORDER_ALLOW_PRIVATE_NETWORK=true` set and restored, since Greenleaf listens on 127.0.0.1): `startRecording` with an explore `pdfTask` (`kind: "explore"`, `explore: { runId: <a test id> }`) on the Greenleaf start URL. Then set `s.pdfRun!.seed = seedFrom(model)` with the test 1 model (slice 4b adds the `startRecording` option, not this slice). Then `resumePdfTrial(s, chooser)`.
   - The chooser stub ends the run at its first turn: it sets `s.trial!.stopRun = "test stop"` and throws. `runAgentTask` ends the turn, and `runExplore` sees `stopRun` and returns. Wait until `s.trial!.status` is no longer `"running"`.
   - Assert `seedRun` was called exactly once, and its 3rd argument is `s.pdfRun!.seed` (`toBe`, the same object).
   - Assert it really seeded: read `runs/<test id>/explore/map.json` (written by `env.save()`). Its `seed.seen` holds all three ids of `seedFrom(model).active`. (`SiteSeed` has no `seen`; the stamp lives on the run map's `seed`, section 4.)
   - Call `runExplore(s.page, s.startUrl, s.trial!, s.pdfRun!, chooser)` again on the same run. This is the re-entry path, `src/explore/run.ts:291-300`. `stopRun` is still set, so it returns at once. Assert `seedRun` still has exactly 1 call.
   - Assert 0 `llm` calls. Then `closeRecording` and remove `runs/<test id>`.
   - Why: tests 1-6 call `seedRun` directly, and slice 4b mocks `runExplore`. Only this test fails if the line in `run.ts` is dropped, passes no seed, or sits outside the `if (!env)` block. harness-r4 also edits `run.ts`, so this line is the one most likely to be lost in a merge.

## Done-check

```sh
npx vitest run tests/exploreSeed.test.ts
npx vitest run tests/exploreMap.test.ts
npx vitest run tests/exploreCases.test.ts
npx vitest run tests/exploreRewrite.test.ts
npx vitest run tests/exploreRevealed.test.ts
npx vitest run tests/exploreFind.test.ts
npx vitest run tests/agentWander.test.ts
npx vitest run tests/agentWanderG1.test.ts
```
Then the full G1 list (architecture 8.3). The fingerprint check matters most here: this slice sits next to fingerprinted code but must not change it.
