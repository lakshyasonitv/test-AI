# Slice 2: store the model and merge when an explore ends

- Phase 1. After slice 1.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture sections 4 (module plan), 5 (storage, gate, concurrency, merge rule 10). PRD AC1, AC2, AC7, AC9, AC38, AC39.

## Goal

When an explore run on a real project ends (finished, stopped, or its browser closed), its map is merged into `site-models/<orgId>/<projectId>/<login>/current.json` in the private bucket, and the run folder (map, shots, turns) is uploaded like any other run.

## Visible outcome

After an explore on a project, the server log shows one line `[site-model] <projectId>/<login>: 5 new screens, 0 stale (run <runId>)`, and the run's `explore/` files are in the bucket. (The tab that shows it is slice 3.)

## ACs covered

AC1, AC2 (routing by final role), AC7, AC9 (end-to-end: closed or stopped runs mark nothing stale), AC38 (site model and log part), AC39.

## Files you may touch

- EDIT `src/artifactStore.ts`: add, next to the upload code, reusing `artifactStoreEnabled`, `ensureBucket`, `artifactBucket`, `getServiceClient`:
  ```ts
  export async function putStoredJson(key: string, value: unknown): Promise<boolean>;   // upsert, contentType application/json; false + log on failure
  export async function getStoredJson<T>(key: string): Promise<T | null>;              // null when off, missing, or unreadable
  ```
  Refuse a key that does not start with `site-models/` (defence in depth: these helpers never write into a run folder).
- NEW `src/server/siteModelStore.ts`:
  ```ts
  export function siteModelOn(orgId: string, projectId: string): boolean;     // artifactStoreEnabled() && UUID.test(orgId) && UUID.test(projectId)
  export function modelPath(orgId: string, projectId: string, login: LoginKey): string;
  export async function loadSiteModel(orgId: string, projectId: string, login: LoginKey): Promise<SiteModel | null>;
  export async function exploreEnded(s: { orgId: string; projectId: string; runId: string }, deps?: { now?: () => string }): Promise<void>;
  ```
  `exploreEnded`: if `!siteModelOn` return; read `runs/<runId>/explore/map.json` (missing -> return); `uploadRunArtifactsSoon(runId)`; then inside a per-model-path promise chain: `loadSiteModel` for `loginKey(map.role)` (or `map.seed.login` when seeded), `mergeRun`, `putStoredJson`, one log line (counts only). Never throws.
- EDIT `src/server/recorderSessions.ts`:
  - In `startTrialRun`'s `.then(() => ...)` (`:940`): when `s.pdfRun?.task.kind === "explore"` and the run's map has `stop` set, `void exploreEnded({ orgId: s.orgId, projectId: s.projectId, runId })`. The run id is `s.pdfRun.task.explore?.runId` (set by the server, `src/server/index.ts:2745`).
  - In `closeRecording` (`:193`): for an explore session, the same call (a closed run is "stopped early": `mergeRun` treats a missing `stop` as early). A per-session flag avoids calling twice for the same end; a later end of the same run (inputs supplied) calls again, which `mergeRun` handles (one history line per run).
- NEW `tests/siteModelStore.test.ts`.

## Interfaces you must honour

- Bucket key layout and gate from architecture section 5. Keys only from UUID-checked ids and `LoginKey`.
- `uploadRunArtifactsSoon` unchanged; the bench's `"bench"` org/project never reaches the bucket.

## Must NOT

- Edit `src/explore/run.ts` (slice 4a owns its one line), `src/agent/**`, `skills/**`, `src/bench/**`, any web file, any migration.
- Add a table, a route, or an env var.
- Write anything but `site-models/...` with the new helpers.

## Tests to add (`tests/siteModelStore.test.ts`)

`vi.mock("../src/artifactStore.js")` with an in-memory object store; write the run's `map.json` under a temp `runs/<id>/explore/` and remove it after. After every merge in this file, call `assertDense(model)` from `tests/siteModelDense.ts` (slice 1) on the stored model.
1. AC1: a visitor run on org/project UUIDs writes exactly one object at `site-models/<org>/<project>/visitor/current.json`; its JSON has `version: 1` and a `revision`.
2. AC2: a run whose role is "Signed in with the run's test login" writes only `.../signed-in/current.json`; a following visitor run does not touch it.
3. AC7: `uploadRunArtifactsSoon` is called with the run id.
4. Gate: org `"bench"` / project `"bench"` -> no store call, no upload call. `artifactStoreEnabled() === false` -> nothing.
5. AC9: a map with no `stop` (closed while waiting) merges new screens and marks nothing stale.
6. Two `exploreEnded` calls for two runs of the same project and login, started together, both land (second merge sees the first).
7. `putStoredJson` refuses a key outside `site-models/`.
8. AC39: no test sets `SUPABASE_*` env; the fake store is the only store touched (assert `getServiceClient` is never called, by mocking `src/db.ts`).
9. AC38: set a fake `process.env.TEST_PASSWORD = "S3cr3t-Login-7781"` (restored after). Write a run `map.json` whose sign-in steps use `${env:TEST_PASSWORD}` and whose `inputs` include a secret input marked `supplied: true`. After `exploreEnded`, the stored model JSON and the captured `[site-model]` log line hold neither `S3cr3t-Login-7781` nor `"supplied":true`.

## Done-check

```sh
npx vitest run tests/siteModelStore.test.ts
npx vitest run tests/siteModel.test.ts
npx vitest run tests/artifactStore.test.ts
npx vitest run tests/trialReplay.test.ts
```
Then the full G1 list (architecture 8.3).
