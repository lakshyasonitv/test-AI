# Architecture: site model, cases from it, sign-in without you (phases 1-3)

- PRD: `.factory/site-model/prd.md`. Settings: `.factory/site-model/settings.md`. Research: `research/site-model-nightly/design.md`.
- Worktree `wt-case-lib`, branch `discovery/case-library`. All `path:line` cites are at 344a396. The build base, written `<base>` below, is fixed once before slice 1 and kept for every slice (section 4, Order): 344a396 if the user answers "build now" to PRD open question 1, harness-r4's final tip if "after".
- Status: design only. Nothing here is applied, committed or pushed.

## 1. Survey

| Item | Value | Evidence |
|---|---|---|
| Language | TypeScript, ESM (`"type": "module"`), Node >= 20.12. Server: Express 4. Web: React 18 + Vite. | `package.json` |
| Validation | zod 3 | `package.json`, `src/schema/ir.ts` |
| Test runner | vitest 4. One file: `npx vitest run tests/<file>.test.ts`. Full suite, never in parallel (agentWander and exploreCases flake under load): `npx vitest run --no-file-parallelism`. | `package.json` `test`; harness-r4 `architecture.md:28` |
| Typecheck | `npm run typecheck` (server, `tsc --noEmit`) and `npm run web:typecheck` (web) | `package.json` |
| Lint | No lint script exists. Typecheck is the lint gate. | `package.json` |
| Offline bench | `npm run bench` in the worktree (no `.env` there, so it runs offline: keys stripped, cassettes replayed). Expect 81/81 (27 offline tasks x 3 repeats), 0 stale. Exit 0. | `package.json` `bench`; `src/bench/cli.ts`; harness-r4 `architecture.md:317` |
| Agent fingerprint | The bench prints it on its summary line: `... , agent <fp>` (`src/bench/cli.ts:51`). It is `agentFingerprint()` = sha256 over `skills/*/SKILL.md`, `src/agent/*.ts`, `src/agent/skills/*.ts` (`src/bench/cassette.ts:35-46`). At 344a396 it is `46765c190fe6453b` (checked for this design with a dependency-free node one-liner, section 8.3). | |
| Setup | `wt-case-lib` has no `node_modules`. Run `npm ci` once before any check (postinstall runs `playwright install`). | checked |
| Explore files | `src/explore/{map,run,page,suggest,cases,score}.ts` are NOT fingerprinted. `src/agent/skills/explore.ts` IS fingerprinted. | `src/bench/cassette.ts:35-39` |

Explore bench tasks (`explore-greenleaf`, `explore-northwind`) are `mode: "live"` (`src/bench/tasks.ts:157-158`). The offline 81/81 never runs an explore. So the explore guard is the unit tests `exploreMap`, `exploreCases`, `exploreSuggest`, `exploreRevealed`, `exploreRewrite`, `exploreFind`, plus the fingerprint.

## 2. Reuse list (reuse before write)

| Need | Reuse | Where |
|---|---|---|
| The explore map types and pure ops | `ExploreMap`, `MapEntry`, `Transition`, `FrontierItem`, `observe`, `pathTo`, `newMap`, `summary` | `src/explore/map.ts:27-87, 98, 117-176, 229-241, 267` |
| Loose screen matching | `labelOverlap` (same rule `observe` uses, `>= 0.5`) | `src/stages/screens.ts:91-98`; `src/explore/map.ts:120-121` |
| Content-hash key pattern | `screenFingerprint`: sha1 of parts joined by `\u0000`, 12 hex chars | `src/stages/screens.ts:76-84` |
| Seen-date pattern | `mergeIntoMap` (`seen` + `lastSeen`, fresh capture wins) | `src/stages/screenMap.ts:85-122` |
| first/last seen + active/stale wording | `project_map_entries` merge rules (read for naming only, not called: its migration is not applied and it holds names only) | `src/kb/projectMap.ts:271-351` |
| Suggestions | `suggest(map)` (pure, no model, no disk) | `src/explore/suggest.ts:17-72` |
| Case IR from a suggestion | `caseIr(map, s, inputs, baseUrl)`, `unmetNeeds` | `src/explore/cases.ts:33-72, 12-14` |
| IR build | `recordingIr`, `appendAction` | `src/stages/recorder.ts:129-141` |
| IR parse (strips unknown keys) | `IR` schema, `parseIr` | `src/schema/ir.ts:115-155`; `src/server/library.ts:96` |
| Save a case without a run | `saveCaseFromIr` | `src/server/library.ts:682-715` |
| New version of a case | `updateCase(..., { ir, changeNote })` | `src/server/library.ts:738-797` |
| File a case in a suite | `addCaseToSuite`, `createSuite`, `listSuites` | `src/server/library.ts:264, 189, 157` |
| One case's `.spec.ts` | `getCaseScript` (stored spec first, else `generateSpec`) | `src/server/library.ts:533-597` |
| Run artifacts to the bucket | `uploadRunArtifacts`, `uploadRunArtifactsSoon` (walks sub folders, so `explore/` is included) | `src/artifactStore.ts:109-150, 58-73` |
| Bucket guard and setup | `artifactStoreEnabled`, `ensureBucket` (private, made on demand), `artifactBucket` | `src/artifactStore.ts:36, 48, 83-104` |
| Bring a run back after restart | `ensureRunLocal`, already called by `GET /runs/:runId/*` after `canAccessRun` | `src/artifactStore.ts:232`; `src/server/index.ts:256-270` |
| Sealing | `encryptSecret`, `decryptSecret`, `custodyFromEnv`, `SealedSecret`, `SecretConfigError` | `src/server/secretStore.ts:104-171, 34` |
| Run secret scrubbing | `rememberRunSecretStrings`, `scrubRunSecrets`, `forgetRunSecretsSoon` | `src/runSecrets.ts:47, 105, 74` |
| Login to env for the child | `credentialEnvVars`, `credentialsFromEnv`, `credentialKindsNeeded`, `SECRET_INPUT_REF`, `SECRET_INPUT_ENV` | `src/stages/credentials.ts:344-470` |
| Login resolution (today) | `resolveCredentialsVia` (env-first / prompt-first; prompts and waits) | `src/server/resolveCredentials.ts:50-73`; wait `src/server/pendingCredentials.ts:24-28` |
| Unattended route | `POST /api/replay/unattended` -> `startReplay(req, res, true)` | `src/server/index.ts:2994, 3027-3186` |
| Replay purchase guard | `replayPurchaseStep`, `REPLAY_BLOCKED_REASON` | `src/stages/replay.ts:256-270`; `src/agent/purchaseGuard.ts:272-297` (import only) |
| Blocked-before-browser pattern | the `signInBlocked` branch in `runReplay` | `src/stages/replay.ts:241-254` |
| Structural sign-in blocked (Salesforce) | `detectSignInBlocked`, `extractFailureDetail`, `computeCaseStatus` call site | `src/stages/executor.ts:664-680`; `src/stages/replay.ts:324-330` |
| Project sign-in row | `project_signin` table, `boundProjectSignIn`, `setProjectSignIn`, `missingTable` | `supabase/migrations/20261201120000_project_signin.sql`; `src/server/library.ts:1118-1239` |
| Test site switch | `testSiteSetting`, `testSiteHostFor`, `replayTestSiteHost` | `src/server/index.ts:3577-3582`; `src/kb/projectMap.ts:606-641` |
| Explore start and resume | `POST /api/recordings` explore branch; `pdfTask.explore` schema; `resumeMap` | `src/server/index.ts:2739-2752`; `src/stages/salesforcePdfTrial.ts:34-42`; `src/explore/run.ts:141-147` |
| Explore end | `startTrialRun(...).then(...)` and `closeRecording` | `src/server/recorderSessions.ts:928-959, 193-201` |
| Walk a path and read a screen | `runStepLive`, `settlePage`, `readFacts`, `maskedShot`, `loginOnPage`, `verifySession` | `src/stages/liveExtend.ts:104` (imported by `explore.ts:10`); `src/explore/page.ts`; `src/stages/hybridDiscovery.ts` |
| Map UI | `ExploreView` (`Detail`, `pathOf`), `ExploreCases` | `web/src/pages/agentic/components/ExploreView.tsx:10-82`; `ExploreCases.tsx` |
| Project page cards | `ProjectPage`, `SignInCard` (pattern for the login card) | `web/src/pages/projects/ProjectPage.tsx:310-311`; `components/SignInCard.tsx` |
| Suite page replay | `startReplay` helper in SuitePage | `web/src/pages/suite/SuitePage.tsx:83-90` |
| Case page script download | `ScriptTab` | `web/src/pages/case/components/ScriptTab.tsx:65-80` |
| Starting an explore from the web | `AgenticPage.start(..., explore)`, `startRecording` | `web/src/pages/agentic/AgenticPage.tsx:67-79`; `web/src/pages/record/recorderApi.ts:45` |

Not reused, on purpose: `project_map_entries` (names only, migration unapplied, D-89 out of scope), the D-72 crawl cache (`src/kb/cache.ts`, local disk, TTL, other shape), `screenMap` storage (LLM cache, TTL drops screens).

No new dependency. The zip writer is ~50 lines of stdlib (`node:zlib` is not needed: entries are stored, CRC32 by a 10-line table).

## 3. Id safety

### Evidence: where explore ids reach prompts, files and keys

| Id | Reaches | Where |
|---|---|---|
| frontier item id `iN` | the model prompt: `Progress: {..., item: "i5", screens: N}` | `src/agent/skills/explore.ts:362` -> `src/agent/loop.ts:351` |
| frontier item id | the loop's no-progress fingerprint (`parts.progress`) | `src/agent/loop.ts:368` |
| frontier item id | turn files `turns/<n>.json` (`item`) | `src/explore/run.ts:128` |
| entry id `sN` | frontier item keys `F|s3|...`, `C|s3|main|...` (dedupe of items) | `src/explore/map.ts:201, 213` |
| entry id | state ids `s3.2`, `revealedBy` | `src/explore/map.ts:160, 163` |
| entry, transition, state, item ids | suggestion ids `reach:s3`, `flow:s3`, `required:s3.1`, `reveal:s3.2`, `coupon-*:s3:<field>`, `blocked:i7` | `src/explore/suggest.ts:33-68` |
| suggestion ids | `cases.json`, "Run selected" picks | `src/explore/cases.ts:95-107`; `web/.../ExploreCases.tsx:103, 119` |
| entry id | map UI selection, path display | `web/.../ExploreView.tsx:12-16, 72` |
| entry labels, control names, field names (NOT ids) | the explore goal line | `src/agent/skills/explore.ts:346-348` |
| cassettes | keyed by task hash (goal, checks, answers, page HTML) and agent fingerprint; answers replayed by call order, never matched by prompt | `src/bench/cassette.ts:9-19, 51-54, 86-94` |
| bench explore scoring | compares routes and headings against `expected-map.json`, not `sN` ids | `src/explore/score.ts:31-63` |

So frontier ids are in every explore prompt, and entry ids are inside item keys, state ids and suggestion ids. Cassettes do not key on ids, but explore prompts would change if ids changed, and the bench explores are live.

### The rule

1. Never rename, renumber or re-derive `id` on entries, transitions, states or frontier items, and never change frontier `key`. `observe()` keeps numbering exactly as today.
2. The content key is a NEW optional field, `contentKey`, on `MapEntry` and `Transition`, added next to `id`. It is named `contentKey`, not `key`, because `FrontierItem.key` already means something else (`src/explore/map.ts:64`).
3. `observe()` never sets `contentKey`. Only the site-model merge sets it (on the model's copy). A fresh, unseeded explore run's `map.json` is byte-identical to today's.
4. Nothing new is put into `prompt()`, `parts.progress` or the goal line. No file under `skills/` or `src/agent/` is edited by any slice (check: `git diff --stat <base> -- skills src/agent` is empty).
5. Stable keys for library cases (`meta.source.key`) are built from content keys, never from `reach:s3`-style ids.

A seeded run (Explore again) starts with the model's entries and items, so its `item` ids and `screens` count differ from a fresh run. That is the feature, not a prompt-format change, and only live explores see it.

## 4. Module plan

New code lives in new modules. Existing files get small, named hooks.

| File | New / edit | What |
|---|---|---|
| `src/explore/siteModel.ts` | new, PURE | types, `loginKey`, `screenKey`, `moveKey`, `revision`, `mergeRun`, `suggestionKey`, `staleScreens`. No disk, no network. |
| `src/explore/seed.ts` | new, browser | `seedRun(page, env, seed)`: copy the model map into the fresh run map, sign in if it can, re-check each active screen. Imports only what is already exported: `pathTo`, `observe` (map.ts), `attemptPlans` (`src/agent/skills/explore.ts:43`, import only), `settlePage` (`src/agent/loop.ts:160`, import only), `runStepLive` (`src/stages/liveExtend.ts:104`), `readFacts`, `maskedShot` (page.ts), `loginOnPage`, `verifySession`. Its walk is ~10 lines of its own (`goTo` and `matches` are closures inside `exploreHandler` and cannot be exported without changing the fingerprint). |
| `src/server/siteModelStore.ts` | new, I/O | `modelPath`, `loadSiteModel`, `saveSiteModel` (per-path promise chain), `exploreEnded(session)` (merge + upload the run). |
| `src/server/siteCases.ts` | new | suggest-from-model and save-to-suite (dedupe by `meta.source.key`), stale-case lookup. |
| `src/server/suiteZip.ts` | new | `zipStored(files)` (stored zip, CRC32 table), `suiteZip(...)`. |
| `src/server/projectSecrets.ts` | new (phase 3) | sealed login + inputs: status, save, remove, `openProjectSecrets` (server only). |
| `src/artifactStore.ts` | edit | add `putStoredJson(key, value)` and `getStoredJson<T>(key)` next to the upload code, reusing `ensureBucket` and `artifactStoreEnabled`. |
| `src/explore/map.ts` | edit | optional fields `MapEntry.contentKey`, `MapEntry.shotRun`, `ScreenState.shotRun`, `Transition.contentKey`, `ExploreMap.seed`; one line in `observe()` that stamps `map.seed.seen` only when `map.seed` exists. |
| `src/explore/cases.ts` | edit | `caseIr`: refuse a path through a commit (AC21); sign-in check step and range (AC30). Labels (`meta.feature`, `sourcePrompt`, AC20) and `meta.source` (AC16) are set by `src/server/siteCases.ts` AFTER `caseIr` returns, so the run-based "Run selected" cases (`src/explore/cases.ts:75-109`, AC37) keep today's labels. |
| `src/explore/run.ts` | edit, ONE line | in `runExplore`, right after `makeEngine`: `await seedRun(page, env, run.seed);` |
| `src/stages/salesforcePdfTrial.ts` | edit | `pdfTask.explore.seed: z.enum(["visitor","signed-in"]).optional()` (what the client asks); `PdfRun.seed?: SiteSeed` (server-only, set by the server, never parsed from a body). |
| `src/server/recorderSessions.ts` | edit | pass `seed` from `startRecording` opts to `pdfRun.seed`; call `exploreEnded(s)` when an explore trial run settles with `map.stop` set, and in `closeRecording` for an explore not yet merged. |
| `src/schema/ir.ts` | edit | optional `meta.source`. |
| `src/server/library.ts` | edit | `saveCaseFromIr` opts gain `sourceRunId?: string`. |
| `src/stages/replay.ts`, `src/stages/executor.ts` | edit (phase 3) | `detectFormSignInBlocked`; pre-browser blocked reasons; per-case secret input. |
| `src/server/index.ts` | edit | routes (section 6); the explore start branch loads the seed; `startReplay` unattended login order (phase 3). |
| `supabase/migrations/20261208120000_project_signin_credentials.sql` | new (phase 3, written only) | section 7. |

### The one call in `src/explore/run.ts`

```ts
// src/explore/run.ts, runExplore, today :291-292
let env = engines.get(run);
if (!env) { env = makeEngine(page, startUrl, state, run); engines.set(run, env); await seedRun(page, env, run.seed); }
```

`seedRun` returns at once when `run.seed` is undefined or the map already has entries (a resumed run). Plus one import line. The server refuses a start that sends both `resumeRunId` and `seed` (400), so the two never meet.

### What `seedRun` does (slice 4a)

1. Copy `seed.map` entries, transitions, frontier, setup, signIn and input names into the fresh `env.map` (its own runId, scope and budget stay). Every copied entry and state keeps its `shotRun`. Frontier `active` -> `open`. Set `env.map.seed = { login, revision, transitions: <count>, seen: [], unchecked: [] }`.
2. If `seed.login === "signed-in"`, `env.login` is set and `map.signIn` exists: open `signIn.loginUrl`, `loginOnPage`, `verifySession`. On success `env.signedIn = true` and `map.role = "Signed in with the run's test login"` (the same literal as `run.ts:270`). Otherwise every `requiresSignIn` screen goes to `unchecked`.
3. For each id in `seed.active` (depth order, at most 80, and stop at half the time budget): `p = pathTo(map, id)`. `blockedBy` (the path repeats a commit) -> `unchecked`, never walked: `MapEntry.reach.steps` is built with no commit check (`src/explore/map.ts:143`), so `pathTo` is the only safe gate. `requiresSignIn` and not signed in -> `unchecked`. Else try each plan of `attemptPlans(map, p)` (goto, `settlePage`, `runStepLive` per step, `settlePage(page, true)`), `readFacts`; a sign-in wall or a thrown error -> `unchecked`. Then `observe(map, facts, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot })`. `observe` stamps `map.seed.seen` itself when it matches. When it matched the entry, take a fresh `maskedShot`, set `entry.shot`, delete `entry.shotRun`.
4. `map.current = undefined`, `env.save()`. The agent loop then explores the open items, including new items `observe` added for new controls on known screens. Nothing else in `run.ts` changes. The end-of-run hook is NOT in `run.ts`: it is in `recorderSessions.ts`, which already owns the trial lifecycle.

### Merge points with harness-r4 (slices 4 and 7)

Read from the slice specs (`wt-disc-s1/.factory/harness-r4/slices/4-error-text-examples.md`, `7-schema-replies.md`) and the builder branch `discovery/transitions` (today 2 commits past 344a396, bench files only).

| Shared file | harness-r4 change | Ours | Resolution |
|---|---|---|---|
| `src/explore/run.ts` | Specs say "Do not change `src/explore/run.ts`" (slice 7 Files, Must NOT; slice 4 Must NOT). Slice 7 changes `Choose` in `src/agent/loop.ts` to `(prompt, schema?) => Promise<unknown>`; `run.ts` imports that type (`:5`) and `wrap()` returns `async (prompt) => ...` (`:105-131`), which still type-checks. | one line in `runExplore` (`:292`) + one import | Different hunks. If a harness-r4 commit does touch `run.ts`, keep both: theirs in `wrap()`/imports, ours after `makeEngine`. Re-run `exploreCases`, `exploreMap`, `exploreRewrite` after the merge. |
| `src/agent/skills/explore.ts` | Specs say no change (slice 4 Must NOT, slice 7 Must NOT). Their loop changes reach explore through the shared loop. | none (fingerprinted, never edited here) | No textual conflict. |
| `src/stages/salesforcePdfTrial.ts` | slice 7 edits the product chooser in `runPdfTrial` (`:84-89`) to forward `jsonSchema`. | `pdfTask.explore.seed` (`:35-42`) and `PdfRun.seed` (`:50-72`) | Different hunks, both kept. |
| `src/agent/loop.ts`, `actions.ts`, `guards.ts`, `skills/*` | slices 4-7 | none | none |
| `src/bench/**`, `src/llm/**` | slices 1-7 | none | none |
| `tests/` | new files `agentErrorText`, `agentExamples`, `agentSchema`, `llmSchemaFallback` | new files with other names | none |

**Fingerprint.** harness-r4 slices 4-7 change the agent fingerprint on purpose, and their T4 re-records the cassettes. So the G1 check (section 8.3) uses the base's value: `46765c190fe6453b` when `<base>` is 344a396, or the value the one-liner prints at harness-r4's final tip when `<base>` is that tip. In both cases `git diff --stat <base> -- skills src/agent` must be empty. The rule: this branch adds nothing to the fingerprinted files.

**Order.** The standing order is harness-r4 first (PRD open question 1). The base is fixed once, before slice 1, and kept for all slices: 344a396 if the user answers "build now", harness-r4's final tip if "after". No slice is rebased partway through, so the G1 fingerprint check means the same thing in every slice. Slices 1-3, 4b and 5-12 do not touch any harness-r4 file. Slice 4a is the only one that touches `run.ts` and `salesforcePdfTrial.ts`. If the base is 344a396, the two branches meet later in one ordinary merge, resolved as in the table above.

## 5. Storage, model shape, merge rules, revision

### Bucket layout (the existing private bucket, `artifactBucket()`)

```
<runId>/...                                         unchanged: run artifacts, now also explore runs (AC7)
site-models/<orgId>/<projectId>/<login>/current.json   one model per project and login (AC1)
```

- `<orgId>`, `<projectId>`: UUIDs, checked with a UUID regex before the key is built. `<login>`: `visitor` | `signed-in`. Nothing else ever goes into the key.
- No `revisions/` snapshots: nothing reads them (YAGNI). The revision string is enough for cases to record.
- Run ids start with a digit (`RUN_ID`, `src/server/index.ts:164`), so `site-models/` never collides with a run folder, and `listRemote(runId)` never lists it.
- Written only by the server's service-role client. Read only after `assertProjectVisible`.
- Gate: `siteModelOn(orgId, projectId) = artifactStoreEnabled() && UUID.test(orgId) && UUID.test(projectId)`. The bench starts recordings with org and project `"bench"` (`src/bench/run.ts:78`), so a live bench never writes a model. When off, explore runs exactly as today and the Site map tab shows the empty state.

### Model JSON (version 1)

```ts
// src/explore/siteModel.ts
export type LoginKey = "visitor" | "signed-in";
export interface Seen { id: string; firstSeen: string; lastSeen: string; seenCount: number; state: "active" | "stale"; lastRun: string }
export interface SiteModel {
  version: 1;
  orgId: string; projectId: string; login: LoginKey;
  revision: string;                 // 12 hex, section below
  updatedAt: string;                // ISO
  map: ExploreMap;                  // model id space; every entry and transition has contentKey; every entry has shotRun
  screens: Record<string, Seen>;    // by screen contentKey; Seen.id = the entry id in `map`
  moves: Record<string, Seen>;      // by move contentKey;   Seen.id = the transition id in `map`
  history: { at: string; runId: string; stop: StopReason | "ended"; added: number; stale: number; seenAgain: number }[]; // newest last, kept to 50
}
export interface SiteSeed { login: LoginKey; revision: string; map: ExploreMap; active: string[] }  // active = entry ids whose screen state is active
```

`map.runId` in the model is the run that last merged. `map.seed` is never stored in the model (removed at merge). The map was redacted by the run's own `save()` (`src/explore/run.ts:209`), and the model holds only what the map holds: names, routes, steps with `${env:...}` references, never values (AC38).

### Login key (AC2)

`loginKey(role)`: `"Visitor"` -> `visitor`; `"Signed in with the run's test login"` and `"Signed in by you"` -> `signed-in`; anything else -> `null` (no merge, logged once). These are the literals at `src/explore/run.ts:199, 270, 297`. A test reads `run.ts` and asserts all three literals are still there, so a rename cannot silently stop merging. The merge target is the run's FINAL role, so a visitor run that signed in mid-way writes only into `signed-in`.

### Content keys (AC3, AC4)

```ts
screenKey(e: MapEntry): string   // sha1(["S", template(e), e.heads.join("|"), baseFields(e), mainButtons(e)].join("\u0000")).slice(0, 12)
moveKey(t, fromKey, toKey): string // sha1(["M", fromKey, toKey, t.actions.join("|"), t.signIn ? "signin" : ""].join("\u0000")).slice(0, 12)
```

- `template(e)` = `e.template ?? e.route` (route already has digit runs normalised, `src/explore/page.ts:13`).
- `baseFields(e)` = sorted unique names of fields WITHOUT `revealedBy` (revealed fields depend on what was clicked).
- `mainButtons(e)` = sorted unique names of `region === "main"` controls with role `button`, minus any name listed in a state's `added` (those appeared after an action).
- No ids, no counters, no URLs with ids, no shot paths. Same pattern as `screenFingerprint` (`src/stages/screens.ts:76-84`).
- A key is assigned once, when the screen first enters the model, and then kept (like ids). A later observation is only matched against it.
- Duplicate key inside one map (rare): the later entry gets `<key>~2`, `~3` by id order.

### Merge rules: `mergeRun(model | null, run: ExploreMap, at: string): SiteModel` (pure)

0. Guards (skip the merge and log one line, never throw): `loginKey(run.role)` is null; the model exists and `run.scope.origin !== model.map.scope.origin` (a second site must not leak into this model); the run is seeded and `loginKey(run.role) !== run.seed.login` (a visitor-seeded run that ended signed in holds visitor ids and visitor screens, so it must not write into the signed-in model, AC2).
1. Seen set S (run entry ids seen in this run): `run.seed ? run.seed.seen : all run entry ids`. A seeded run's copied entries count as seen only when `observe()` matched them in this run (AC8).
2. Finished normally: `run.stop === "complete"`. Every other stop, and no stop (closed while waiting), is "stopped early" (AC9).
3. Match run entries to model entries, in run id order: by `r.contentKey ?? screenKey(r)` equal to a model key; else the loose rule `observe()` uses (same `template`, same `heads`, `labelOverlap(baseFields) >= 0.5`) against a not-yet-claimed model entry. Each model entry is claimed at most once.
4. Matched and in S: `lastSeen = at`; `seenCount + 1` only if `lastRun !== run.runId` (a resumed run that ends twice counts once); `state = "active"`; content (fields, controls, states, shot, reach, heads, labels, shape, instances, template, kind, status, requiresSignIn, depth) is replaced by the run's, ids remapped, `shotRun = run.runId`. Matched and not in S: nothing changes.
5. Not matched AND in S: added with the next model id (`s<n+1>`), `contentKey = screenKey(r)`, `firstSeen = lastSeen = at`, `seenCount = 1`, `active`, `shotRun = run.runId`.
6. Stale: only when finished normally. A model screen not matched by any r in S, whose route is inside `run.scope` (origin + pathPrefix), and not in `run.seed?.unchecked`, becomes `stale`. A move becomes `stale` when either of its screens is stale. Nothing is ever deleted.
7. Transitions: remap `from`/`to`; match by `moveKey`; new ones get the next `t<n+1>`. A move is "seen" when it was made in this run (seeded: index >= `run.seed.transitions`; unseeded: all).
8. Frontier: item keys contain entry ids as whole `|`-separated segments (`F|s3|...`, `C|s3|main|...`); replace those segments through the entry id map, then match by key; new items get `i<n+1>`; `entry` and `into` remapped. `active` items are stored as `open`.
9. States: ids are `<entryId>.<n>`; rewrite the prefix through the id map; `revealedBy` likewise; `by` through the transition id map. `shotRun` on a state = the run it came from.
10. `setup` (`at` remapped, deduped), `signIn` (the run's if set, else kept), `inputs` (union by name; `supplied` set to false: values are never stored).
11. History: one line per run id. A run that ends twice (inputs supplied, then it ends again, `src/server/recorderSessions.ts:1037-1043`) replaces its own line; otherwise `history.push({ at, runId, stop: run.stop ?? "ended", added, stale, seenAgain })`.
12. `revision` recomputed.

For a seeded run, run ids already equal model ids, so steps 3-9 map every id to itself. One code path covers both cases.

**Invariant (asserted after every `mergeRun` in tests):** model entries are exactly `s1..sN` in array order, transitions `t1..tN`, frontier items `i1..iN`, with no gap or repeat. `observe()` mints the next id from the array length (`src/explore/map.ts:140, 150, 195`), so a gap would make the next seeded run mint a duplicate id.

### Revision (AC6)

`revision(model) = sha1([...Object.keys(screens).sort(), "|", ...Object.keys(moves).sort()].join("\n")).slice(0, 12)`. Same keys give the same revision; adding or removing one key changes it. Seen dates and states are not in it.

### Concurrency

The server is one replica by decision (`DECISIONS.md:847`). `saveSiteModel` runs load-merge-save inside a per-path promise chain (same pattern as `uploading` in `src/artifactStore.ts:107-140`), so two explore runs ending together cannot lose a merge.

## 6. API routes and UI

All routes: `requireRole(...)` + `assertProjectVisible(userId, orgId, role, projectId)` first; `login` must be `visitor` or `signed-in`; bodies validated with zod; errors through `sendAccessError`.

### Phase 1

| Route | Role | Returns |
|---|---|---|
| `GET /api/projects/:projectId/site-model?login=visitor\|signed-in` | viewer | `{ model: SiteModel \| null, logins: LoginKey[] }` (`logins` = which models exist, read with two `getStoredJson` calls) |
| `POST /api/recordings` (existing) with `pdfTask.explore.seed = <login>` | tester | the server loads that model; if none, or its `map.scope.origin` differs from the start URL's origin, it starts a plain explore with a notice; `seed` together with `resumeRunId` -> 400; it never accepts a map from the body |

Explore run upload (AC7): `exploreEnded` calls `uploadRunArtifactsSoon(runId)`. Screenshots in the tab load through the existing `/runs/<shotRun>/explore/<rel>` route, which restores from the bucket after its access check (`src/server/index.ts:256-270`) (AC11).

UI:
- `ProjectPage` gets a two-button tab row: "Overview" (today's cards) and "Site map". State in the hash query (`?tab=map`) so a reload keeps it.
- New `web/src/pages/projects/components/SiteMapTab.tsx`: login switch (only logins that have a model), the history lines ("12 Dec: 3 new screens, 1 stale"), "Explore again", and the map. The history text comes from `historyLine` in a new node-free file `web/src/pages/projects/components/siteMapText.ts` (no runtime imports), so vitest can unit-test it.
- `ExploreView` is reused, not copied: add an optional prop `model?: { map: ExploreMap; screens: Record<string, Seen> }`. With it, ExploreView builds its groups from `model.map` (by route) instead of the poll summary, shows last seen and a "stale" mark per entry, uses `e.shotRun ?? map.runId` (and `s.shotRun`) for images, and hides model turns (they belong to many runs). Without it, behaviour is unchanged.
- Empty state (AC12): "No site map yet." with "Explore this site" -> `#/agentic/<projectId>`.
- "Explore again" -> `#/agentic/<projectId>/explore/<login>`. AgenticPage reads the extra route part and calls its existing `start(false, false, { seed: login, ...(login === "signed-in" ? { login } : {}) })`; for `signed-in` the existing explore login inputs of `AgentStartForm` are shown first, and nothing starts until Start is pressed. For `visitor` the start runs once, on the first render where `startUrl` is set (it is `""` until `/api/projects` loads), behind a `useRef` guard (`<StrictMode>` runs mount effects twice in dev); in the same effect run `history.replaceState` sets the hash to `#/agentic/<projectId>`. So a reload or Back/Forward can never start a second explore: the plain agentic page never starts a run by itself. `replaceState` fires no `hashchange`, so the page stays mounted.

### Phase 2

| Route | Role | Body / returns |
|---|---|---|
| `GET /api/projects/:projectId/site-model/suggestions?login=` | viewer | `{ revision, suggestions: (Suggestion & { key: string })[] }` from `suggest(model.map)`; no model call, no browser (AC13) |
| `POST /api/projects/:projectId/site-model/cases` | tester | `{ login, picks: { key, inputs: Record<string,string> }[], suite: { id } \| { newName } \| null }` -> `{ saved: { key, caseId, version, created: boolean }[], refused: { key, reason }[] }` |
| `GET /api/suites/:suiteId/download` | viewer | `application/zip`, `Content-Disposition: attachment; filename="<suite>.zip"` |
| `GET /api/projects/:projectId/site-model/stale-cases` | viewer | `{ caseIds: string[] }`: cases whose `meta.source.screen` is `stale` in their login's model |

Save rules (AC14-AC21):
- The server rebuilds the suggestion from the stored model by `key` (never trusts a suggestion from the body). Unknown key -> refused "no longer in the site map".
- Secret needs are not sent and not stored: the server passes a placeholder to `caseIr` only to satisfy `unmetNeeds`, and `caseIr` already writes `SECRET_INPUT_REF` for a secret need (`src/explore/cases.ts:56`). The need's NAME goes into `meta.source.secretInput`.
- Non-secret needs come from `picks[].inputs`; a missing one -> refused with `needs <name>`.
- `caseIr` throws -> refused with its message (AC14). One bad pick never stops the others.
- Dedupe (AC17): `test_cases` where `project_id = p` and `ir->meta->source->>key = key` (PostgREST JSON filter). Found -> `updateCase(..., { ir, changeNote: "Explored again: <title> (revision <rev>)" })`. Not found -> `saveCaseFromIr(..., { sourceRunId, changeNote })`. If a suite was picked and the case is not in it, `addCaseToSuite`.
- `suite: { newName }` -> `createSuite` first ("Explored: <host>" prefilled by the UI). `null` -> "No suite".
- `sourceRunId` = `model.screens[screenKey].lastRun` of the case's screen (AC19). Version-1 note: `Explored: <title>. Screens: <labels>. From explore run <runId>.`

`meta.source` (AC16), declared in `src/schema/ir.ts` so `parseIr` keeps it:

```ts
source: z.object({
  kind: z.literal("explore"),
  key: z.string().max(80),          // suggestionKey: "<kind>:<12 hex>" from content keys, never "reach:s3"
  screen: z.string().max(40),       // screen contentKey of the suggestion's path screen
  revision: z.string().max(40),
  login: z.enum(["visitor", "signed-in"]),
  secretInput: z.string().max(120).optional(),   // the NAME of the secret need, never a value
  signIn: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional(), // phase 3, slice 12
}).optional(),
```

`suggestionKey(model, s)` = `<prefix of s.id>:` + sha1 of `[prefix, ...s.evidence.entries.map(contentKey), extra]` (12 hex), where `extra` is the state's kind + added/errors for `required`/`reveal`, the field name for `coupon-*`, the unlock name for `blocked`.

UI:
- `SiteMapTab` gets "Suggest cases" -> a reused `ExploreCases` in a new mode (prop `save?: { projectId, login }`): nothing ticked by default (it already starts empty, `ExploreCases.tsx:92`); needs shown as today; secret needs show "asked at replay or saved on the project page" instead of an input; a suite picker (`<select>`: the project's suites from `GET /api/suites?projectId=`, "New suite…" with a name box prefilled "Explored: <host>", "No suite"); "Save to suite". The result lists saved (link to case) and refused (reason). "Run selected" / "Replay saved cases" stay in run mode only.
- `SuitePage`: "Download suite" (`<a href=/api/suites/:id/download download>`); a "check this case" chip on rows whose id is in `stale-cases`.
- `CasePage`: "From explore run <id>" link to `#/runs/<id>` when `sourceRunId` is set and `ir.meta.source?.kind === "explore"`; the same "check this case" chip.

Zip (AC22): `tests/<nn>-<slug>.spec.ts` per case from `getCaseScript` (so the bytes equal "Download .spec.ts"), `playwright.config.ts` (testDir `tests`, no secrets), `.env.example` with `NAME=` lines for every `process.env.<NAME>` the specs read (regex over the spec text), and nothing else. No value is ever read to build it.

### Phase 3

| Route | Role | Body / returns |
|---|---|---|
| `GET /api/projects/:projectId/test-secrets` | tester | `{ available: boolean, sealing: boolean, login: { savedAt } \| null, inputs: { name, savedAt }[], testSite: boolean, salesforce: boolean }`. Never a value. |
| `PUT /api/projects/:projectId/test-secrets/login` | admin | `{ username, password, smsCode? }` -> status |
| `DELETE /api/projects/:projectId/test-secrets/login` | admin | 204 |
| `PUT /api/projects/:projectId/test-secrets/inputs/:name` | admin | `{ value }` -> status; 400 "Secret test inputs can only be saved on a project marked as a Test site." when the switch is off |
| `DELETE /api/projects/:projectId/test-secrets/inputs/:name` | admin | 204 |
| `POST /api/replay/unattended` (existing) | tester | unchanged shape; login order changes (section 7) |
| `POST /api/replay` (existing) | tester | optional body `secretInputs: Record<string,string>` for an attended run of a case that needs one |

UI:
- New `web/src/pages/projects/components/TestLoginCard.tsx` next to `SignInCard` on the Overview tab: for a non-Salesforce project, username, password (type password, `autocomplete="new-password"`), optional SMS code; after save only "Saved on <date>" with "Replace" and "Remove" (AC25). Secret inputs section: rows by name with "Replace"/"Remove", shown only when the Test site switch is on (AC27). `available: false` -> "Not available yet: the database update for saved test logins is not applied." (AC35). `sealing: false` -> "Sealed logins are not set up on this server." (AC33).
- `SuitePage`: "Run unattended" -> `POST /api/replay/unattended { suiteId }` (AC28).
- `SuitePage` and `CasePage` attended Run (the only two pages that start a replay: `SuitePage.tsx:85`, `CasePage.tsx:431`): when a picked case has `meta.source.secretInput` and the project has no saved value with that name, a small password input appears next to the Run button; its value is posted as `secretInputs` and never kept in state after the request. Left empty, nothing is sent and the server blocks that case (section 7).

## 7. Phase 3: migration, unattended sign-in, refused sign-in, missing key

### Migration file (written, NOT applied): `supabase/migrations/20261208120000_project_signin_credentials.sql`

```sql
-- Saved test login per project (site-model phase 3, AC25-AC27, AC34).
-- WRITTEN, NOT APPLIED. Apply only after 20261201120000_project_signin.sql and 20261203120000_project_test_site.sql.
-- Adds the 'credentials-form' kind and ONE sealed column. The sealed value is AES-256-GCM output of
-- src/server/secretStore.ts (ct, iv, tag, custody). The key is held outside the database (LLM_KEY_FILE).
-- It holds, sealed together: the test username, password, optional fixed SMS code, and secret test inputs.
-- A 'salesforce-connection' row may also carry sealed secret inputs here; its sign-in stays OAuth.

alter table public.project_signin drop constraint if exists project_signin_kind;
alter table public.project_signin
  add constraint project_signin_kind check (kind in ('salesforce-connection', 'credentials-form'));

alter table public.project_signin add column if not exists sealed jsonb;

alter table public.project_signin drop constraint if exists project_signin_sealed_shape;
alter table public.project_signin
  add constraint project_signin_sealed_shape check (
    sealed is null or (sealed ? 'ct' and sealed ? 'iv' and sealed ? 'tag' and sealed ? 'custody')
  );

alter table public.project_signin drop constraint if exists project_signin_credentials_form;
alter table public.project_signin
  add constraint project_signin_credentials_form check (kind <> 'credentials-form' or sealed is not null);

comment on column public.project_signin.sealed is
  'Sealed test secrets (login, SMS code, secret test inputs) as secretStore output. Never plaintext. Service role only.';
```

RLS stays as the base file set it (on, no policy: service role only). No new table, no schedule table.

### Dry-run note (written, nothing run): `supabase/APPLY-site-model.md`

- Apply in this order, and only these: `20261201120000_project_signin.sql`, `20261203120000_project_test_site.sql`, `20261208120000_project_signin_credentials.sql`.
- Excluded: `20261202120000_project_map.sql`. So do NOT use a plain `supabase db push` (it would apply it too).
- Dry run the user can run (transaction rolled back; it still connects to the database, so only the user runs it):
  ```sh
  ( echo 'begin;'; cat supabase/migrations/20261201120000_project_signin.sql supabase/migrations/20261203120000_project_test_site.sql supabase/migrations/20261208120000_project_signin_credentials.sql; echo 'rollback;' ) | psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1
  ```
- Apply: the same pipe with `commit;` instead of `rollback;`.
- The factory never runs either command.

An offline check is a unit test that reads the new file and asserts: it alters only `project_signin`; the kind list is exactly the two kinds; exactly one column is added (`sealed`); no `create table`. And that the three listed files exist.

### Sealed store (`src/server/projectSecrets.ts`)

```ts
type ProjectSecrets = { login?: { username: string; password: string; smsCode?: string; savedAt: string }; inputs?: Record<string, { value: string; savedAt: string }> };
export async function testSecretsStatus(orgId, projectId): Promise<Status>;                 // no values
export async function saveTestLogin(userId, orgId, role, projectId, body): Promise<Status>;
export async function removeTestLogin(...): Promise<void>;
export async function saveTestInput(userId, orgId, role, projectId, name, value): Promise<Status>;  // refused unless test site on
export async function removeTestInput(...): Promise<void>;
export async function openProjectSecrets(orgId, projectId): Promise<{ secrets: ProjectSecrets } | { unavailable: "no-key" | "no-migration" | "unreadable" } | null>; // server only, never routed
```

- The whole `ProjectSecrets` JSON is sealed with one `encryptSecret` call into `project_signin.sealed` (AC26). Save = open (if any), change one part, seal all, upsert. Removing the last part: a `credentials-form` row is deleted; a `salesforce-connection` row gets `sealed = null`.
- Reads select `sealed` explicitly. A missing table or column (`missingTable`, or code `42703`) -> `available: false` (AC35).
- `custodyFromEnv() === null` -> save answers 503 "Sealed logins are not set up on this server" (AC33). `decryptSecret` throwing -> `unavailable: "unreadable"`, logged without values.
- Salesforce projects: the login form is refused (400 "This project signs in with its Salesforce connection.") so OAuth Connect stays the only sign-in (AC32). Inputs are allowed when the Test site switch is on (AC27).
- `boundProjectSignIn` stays as is: it already returns null for any kind but `salesforce-connection` (`src/server/library.ts:1164`). `setProjectSignIn` upserts without `sealed`, so a PostgREST upsert keeps the column.

### Unattended replay without a prompt (AC29)

In `startReplay` when `unattended`:
1. `opened = await openProjectSecrets(orgId, P)` where `P = cases[0].projectId`. `startReplay` accepts cases from several projects (`src/server/index.ts:3059`), so a project's secrets are used ONLY for that project's cases: a case of another project that needs a login or a secret input is blocked before any browser with "Run one project's cases at a time to use its saved login." (otherwise project A's password would be typed into project B's form on the same origin).
2. Login order: `opened.secrets.login` -> `credentialsFromEnv()` (unchanged) -> none. `resolveCredentialsVia` is NOT called on this path, so nothing is asked and nothing waits.
3. Secret inputs: `secretInputs = opened.secrets.inputs` (values). `rememberRunSecretStrings(runId, [username, password, smsCode, ...input values])` before the run starts, so every event and file is scrubbed (`src/runSecrets.ts:47`).
4. Pre-browser blocks, computed per case in `startReplay` and passed to `runReplay` as `blockedFor?: (c: ReplayCase, index: number) => string | undefined` (checked before the purchase guard, same shape as the `signInBlocked` branch):
   - a case with `credentialKindsNeeded(c.ir.steps).length > 0` and no login -> `blocked`, `needsAttention`, reason "No test login saved for this project." (or "Sealed logins are not set up on this server." when `opened.unavailable === "no-key"` and env has none);
   - a case whose steps hold `SECRET_INPUT_REF` and no value for `meta.source.secretInput` -> `blocked`, `needsAttention`, reason "Blocked, needs input: <name>.";
   - other cases run as usual.
5. `runReplay` gains `secretInputs?: Record<string, string>`; per case the value is `secretInputs[c.ir.meta.source?.secretInput ?? ""] ?? secretInput`, given to the child as `TEST_SECRET_INPUT` exactly as today (`src/stages/replay.ts:312`). `smsCode` goes to the child as the env value `TEST_SMS_CODE`, next to `TEST_SECRET_INPUT` at `src/stages/replay.ts:312`. No saved step references it yet, so `isEnvValueRef` (`src/stages/credentials.ts:458-462`) is NOT widened (open question 3).

Attended `/api/replay` keeps prompt-first. A case with a saved secret input uses it without asking; a case without one uses the body's `secretInputs`. If neither gives a value for a case whose steps hold `SECRET_INPUT_REF`, that case ends `blocked`, `needsAttention`, "Blocked, needs input: <name>." through the same `blockedFor` path (step 4), before any browser. It never runs with an empty `TEST_SECRET_INPUT`, which would be a false `failed`. The login reasons of step 4 stay unattended only: the attended login is still asked by the prompt.

**Deviation for the Product Lead (AC27).** AC27 says an attended replay with no saved value "still asks next to the login". The login is asked on the run page by the existing credential prompt; this design asks the secret input on the page where Run is pressed (suite page or case page), just before the run starts, not inside that prompt. Reason: the credential prompt is drawn from a `credentials` event whose `fields` are login kinds only (`src/server/index.ts:3140-3160`), and widening it touches the prompt UI and `pendingCredentials` for every run. If the Product Lead wants it inside the prompt, slice 11 grows by that UI change; say so before slice 11 starts.

Before the migration is applied, `openProjectSecrets` returns `{ unavailable: "no-migration" }`, so steps 2-4 fall back to env exactly as today, except that nothing is ever asked: unattended runs behave as today (env-first) when env has a login (AC35). The blocked reasons above are the only new outcome.

### Structural detection of a refused sign-in (AC30, AC31)

- `caseIr`, when it adds the sign-in block (`src/explore/cases.ts:60-61, 66` today), appends one check step after the login steps: `{ action: "assert", assertion: "hidden", target: <the password field target from the login fill step that holds PASSWORD_REF> }`. "Password field gone" is structure, not text. If the map's sign-in steps hold no password target, no check step and no range are added (the case is then judged as today).
- After the full step list is built (`appendAction` may merge steps), the range is found by step id: `from` = 1-based index of the sign-in navigate, `to` = 1-based index of the check step. Stored in `meta.source.signIn`.
- `src/stages/executor.ts`: new pure `detectFormSignInBlocked(ir, raw)` next to `detectSignInBlocked`, using the same `extractFailureDetail(raw).failedStep` (generateSpec emits one `test.step` per IR step, in order, `src/stages/executor.ts:656-663`). Failing step inside `[from, to]` -> `{ reason: "Test login refused. Update it on the project page.", needsAttention: true, screenshot }`. No page text is read.
- `src/stages/replay.ts:327-329`: `detectSignInBlocked(...) ?? detectFormSignInBlocked(...)`, only on a failed, non-overridden case. `computeCaseStatus` then gives `blocked`. A failure after the range stays `failed`.

### Missing sealing key (AC33)

- Save: 503 with "Sealed logins are not set up on this server". The card shows it and disables the form.
- Unattended: a case that needs a login, with no sealed login usable and no env login, ends `blocked` + needs attention with "Sealed logins are not set up on this server." Nothing throws past the route.

## 8. Test plan

### 8.1 Rules for every test

- `vi.mock("../src/artifactStore.js")` (or inject `deps`) so `putStoredJson`/`getStoredJson`/`uploadRunArtifactsSoon` are in-memory fakes. A test that would reach `getServiceClient()` uses a fake client object, as `tests/projectSignIn.test.ts` and `tests/library.test.ts` do. No test sets real Supabase env values. No `.env` is read (vitest does not load it; never add `--env-file`).
- No live model call: any path that could call `llm()` has `vi.mock("../src/llm/client.js")` and asserts 0 calls where an AC says so.
- Browser tests use local pages (`page.setContent` or a local `http.createServer`), as `tests/agentReplay.test.ts` and `tests/exploreCases.test.ts` do.
- Secrets in tests are fixed fake strings (e.g. `S3cr3t-Login-7781`), and a scan asserts they appear nowhere they must not (AC38).

### 8.2 New test files (owner slice in brackets)

- `tests/siteModel.test.ts` [1]: AC3 (key ignores ids), AC4 (two maps with different `s`/`t` numbering, same keys), AC5 (seen dates), AC6 (revision same/changes), AC8 merge part (seeded seen vs not), AC9 (early stop marks nothing stale), scope guard, `~2` duplicate keys, id remap of states/items/revealedBy, loginKey literals pinned against `run.ts`. The dense-id check `assertDense` lives in the helper `tests/siteModelDense.ts` [1] (not a `.test.ts` file, so vitest does not run it), so slices 2 and 4a reuse it.
- `tests/siteModelStore.test.ts` [2]: AC1 path and gate (bench org skipped), AC2 routing by final role, AC7 upload called, idempotent second end of the same run, per-path serialisation, AC38 model part (neither a login value nor `supplied: true` in the stored model or the log line), `assertDense` after every merge.
- `tests/siteMapRoute.test.ts` [3]: AC10 data and the history line text from `siteMapText.ts`, AC11 (empty `runs/`, model from the fake bucket, shot served through `ensureRunLocal` mock), AC12 (no model -> `model: null`, 200).
- `tests/exploreSeed.test.ts` [4a]: AC8 with a local site: seeded run re-checks active screens; a resume-style copy (`seedRun` skipped) leaves them unseen and they go stale after merge (the "would fail" test); a changed page adds a new screen and stales the old one; unchecked screens (commit path, sign-in without login) never stale; `assertDense` after every merge; test 7: the real `runExplore` calls `seedRun` once with `run.seed` (`toBe`), the run map's `seed.seen` holds the active ids, a second `runExplore` on the same run does not call it again, 0 `llm` calls.
- `tests/exploreAgainRoute.test.ts` [4b]: `seed` with `resumeRunId` -> 400; a seed whose model has another origin -> plain explore; AC8 hand-off: same origin -> `startRecording` gets `seed` deep-equal to `seedFrom(model)`, no model -> no `seed` and `signInNotice` equal to the "fresh explore" notice; the real `startRecording` puts `seed` on `s.pdfRun.seed`, the same object `runExplore` gets as `run.seed`.
- `tests/exploreCaseIr.test.ts` [5]: AC16 (meta.source survives `parseIr`; old IR without it parses), AC20 labels, AC21 (path through a commit refused with "replays an earlier order"; `flow:` own commit allowed), `saveCaseFromIr` writes `source_run_id` (fake client).
- `tests/siteCases.test.ts` [6a]: AC13 (0 `llm` calls), AC14 (nothing saved unless picked; caseIr error returned as reason), AC15, AC17 (second save -> `updateCase`, no insert; other revision same key -> same case), AC18 (new suite / no suite), AC19 (source run id and note).
- `tests/suiteZip.test.ts` [7]: AC22 (unzip with a tiny stdlib reader in the test: one spec per case, config, env example with names only; seeded secret values absent). AC23 (`runReplay` of a saved explored case with `REPLAY_REGROUND` unset: `llm` mock 0 calls; `runSpec` mocked).
- `tests/staleCases.test.ts` [8]: AC24.
- `tests/migrationSiteModel.test.ts` [9]: AC34 file checks.
- `tests/projectSecrets.test.ts` [10]: AC25 (no route returns a value), AC26 (only `sealed` written; plaintext never in the row), AC27 (inputs refused without Test site; Salesforce row keeps its kind), AC33 (no key -> 503 text), AC35 (missing column -> `available: false`).
- `tests/unattendedSignIn.test.ts` [11]: AC28 (button calls the route, web test or route test), AC29 (`askCredentials` mock never called; blocked reasons; order sealed -> env -> none), AC27 attended (no saved and no body value -> `blocked`, needs input), AC33 run side, AC38 scan (events, run files, zip, API responses; the model part is in slice 2).
- `tests/formSignInBlocked.test.ts` [12]: AC30 (range recorded, check step is `assert hidden` on the password target), AC31 end to end with a local login page that re-renders on a wrong password -> `blocked`; right password but a later failing assert -> `failed`.

### 8.3 G1 check list (every slice, pasted in the slice report)

`<base>` is the build base, fixed once before slice 1 and kept for every slice (section 4, Order). `<base fp>` is the agent fingerprint at `<base>`: `46765c190fe6453b` when `<base>` is 344a396; when `<base>` is harness-r4's final tip, the value the one-liner below prints on that tip before slice 1, written into the slice 1 report.

Run in `C:/Users/Lakshya Soni/Documents/testbench/wt-case-lib`:

```sh
BASE=344a396                                # or harness-r4's final tip; fixed once before slice 1, never changed
npm ci                                      # once, if node_modules is missing
npx vitest run tests/<each new or touched test file>.test.ts   # one file at a time
npx vitest run tests/exploreMap.test.ts tests/siteModel.test.ts   # ids not renumbered: both green
git diff --quiet "$BASE" -- tests/exploreMap.test.ts && echo unchanged   # must print "unchanged"
npx vitest run --no-file-parallelism        # full unit suite, sequential; all green
npm run typecheck
npm run web:typecheck                       # slices that touch web/
npm run web:build                           # slices that touch web/: proves no Node module (node:crypto via siteModel.ts or screens.ts) reached the browser bundle
test ! -e .env && npm run bench             # offline bench: 81/81, 0 stale, exit 0; summary line ends "agent <base fp>"
node -e 'const fs=require("fs"),p=require("path"),c=require("crypto");const L=(d,k)=>fs.existsSync(d)?fs.readdirSync(d).filter(k).map(n=>d+"/"+n):[];const f=[...L("skills",()=>true).flatMap(d=>fs.existsSync(p.join(d,"SKILL.md"))?[d+"/SKILL.md"]:[]),...L("src/agent",n=>n.endsWith(".ts")),...L("src/agent/skills",n=>n.endsWith(".ts"))].sort();const h=c.createHash("sha256");for(const x of f)h.update(x+"\n"+fs.readFileSync(x,"utf8").replace(/\r\n/g,"\n")+"\n--\n");console.log(h.digest("hex").slice(0,16))'   # must print <base fp>
git diff --stat "$BASE" -- skills src/agent # must print nothing and exit 0
git status --porcelain -- supabase/migrations   # only slice 9 may add exactly one new .sql file
```

`tests/rlsPolicies.integration.test.ts` is in the default include but skips unless pointed at a project through `.env.rls` (its header, `:21`); the full suite never touches a real database.

`test ! -e .env` checks only that the file does not exist; it never opens it. If it exists, stop and report: never run `npm run bench` in a worktree with a `.env`.

### 8.4 Manual checks for the user (G5)

There is no web test runner (`vitest.config.ts:7-9`), and jsdom or testing-library would be a new dependency. So every slice with web work (3, 4b, 6b, 7, 8, 10, 11) has a "Manual checks for the user" list under "Tests to add": one line per UI-only part of an AC, with steps and the expected result. The user runs them at G5 against live storage. The factory never runs the app against the real bucket or database to do them. The builder copies the list into the slice report, unticked.

## 9. Stack rules for developer briefs

### React (web/)
- Function components and hooks only, as the existing pages. No new npm package.
- Imports from `src/explore/siteModel.ts`, `src/explore/map.ts` and `src/server/**` are `import type` only. `siteModel.ts` uses `node:crypto`, and so does `screens.ts` behind `map.ts`; a value import would put Node code into the Vite bundle. (`ExploreCases` already value-imports `suggest`, which imports only types; keep it that way.)
- Reuse `api`, `ErrorNote`, `Loading`, `useLoad`, the `dl-btn-inline` / `panel` / `rx-ag-*` classes. Reuse `ExploreView` and `ExploreCases` through props; do not fork them.
- Never put a secret in React state longer than the request that sends it; clear the input after save. Inputs for secrets are `type="password"` with `autocomplete="new-password"`.
- Never render server text with `dangerouslySetInnerHTML`.
- Every new button has a visible label; status text uses `role="status"`, errors `role="alert"`, as `ExploreCases` does.

### Supabase / Postgres
- Never apply a migration, never run SQL against a remote database, never call `supabase db push`. Write files only.
- Server code uses the service-role client only (`getServiceClient`), and every query filters by `organisation_id` and `project_id` that the caller was proven to see.
- A missing table or column is "not available yet", not a 500 (reuse `missingTable`; add code `42703`).
- The bucket is private. Keys are built only from validated UUIDs and the two login words.
- jsonb filters use PostgREST paths (`ir->meta->source->>key`); no raw SQL from the server.

### Node / TS security
- Validate every body with zod, with max lengths. Reject unknown `login` values.
- Never log, emit, write or return a secret value: not the login, SMS code, secret inputs, sealed blob, or key path contents. Log counts and names only.
- Register every opened secret with `rememberRunSecretStrings(runId, values)` before the run starts.
- Secrets reach Playwright only as env values of the child process (`credentialEnvVars` path).
- Role checks: `requireRole` on the route plus `assertProjectVisible` (or `loadCasesForReplay`) before any read or write. Admin for writing secrets, as `PUT /signin`.
- Never touch `skills/`, `src/agent/`, `src/bench/**` (except read-only imports in tests), cassettes, or fixtures.
- No new env var, no Azure change. `LLM_KEY_FILE` is read through `custodyFromEnv` only.

## 10. Risks

- R1. Key drift: a screen whose main buttons change between visits gets a new computed key. Mitigation: keys are assigned once and kept, and merge falls back to the `observe()` loose rule before adding a new screen. A real redesign still shows as "1 new, 1 stale", which is honest.
- R2. Seeded run cost: the re-check walks every active screen before exploring. Capped at 80 screens and half the time budget; screens past the cap are "unchecked" (never staled by that run).
- R3. Signed-in re-check needs a login. Without one (phase 1, "Signed in by you"), sign-in screens are unchecked; the run's normal wall hand-off still works. Phase 3's sealed login is not wired into Explore again in this round (out of scope; noted for later).
- R4. Merge of an unseeded run into an existing model (for example a plain explore on a project that already has a model) uses the general remap path. A SEEDED run whose final login differs from its seed is skipped, not remapped (section 5, rule 0), so a visitor "Explore again" where a person signs in at a wall adds nothing; the UI says so in the run notice. It is the most complex pure code here; slice 1 tests it directly with two maps with different numbering.
- R5. `appendAction` merges steps, so the sign-in range must be found by step id after the build, not counted before (slice 12).
- R6. Fixed SMS code: stored and passed as `TEST_SMS_CODE`, but no recorded step references it yet. Real SMS sign-in stays a person-only wall until open question 3 is answered.
- R7. The fingerprint check is the base's value, fixed once before slice 1 (section 4, Fingerprint and Order). No slice is rebased partway through.
- R8. The model JSON can grow (the full map). Today's maps are small (tens of screens); the history list is capped at 50. If a model passes 8 MB (`MAX_FILE_BYTES`), save logs and keeps the last good one.
- R11. A replay selection can span projects (`src/server/index.ts:3059`). Sealed secrets are opened for one project and used only for its cases; other projects' sign-in cases are blocked with a plain reason (section 7). Slice 11 test 6b pins it.
- R10. `caseIr` changes (AC21, AC30) also reach "Run selected" from a run. `tests/exploreCases.test.ts` signs in to Greenleaf (password target `{ label: "Password" }`) and expects `passed`/`failed`; slices 5 and 12 must keep it green unchanged.
- R9. `exploreEnded` runs after `runPdfTrial` resolves; a server crash between the end and the merge loses that merge (the run's own map.json is still uploaded on the next end or stays on disk). Accepted.

## 11. Slices (build order)

| n | Slice | ACs | Main files | Touches a harness-r4 file |
|---|---|---|---|---|
| 1 | `slices/1-site-model-core.md` | AC2 (key), AC3-AC6, AC8 (merge), AC9 (merge) | NEW `src/explore/siteModel.ts`; `src/explore/map.ts` (types) | no |
| 2 | `slices/2-store-and-merge-on-end.md` | AC1, AC2, AC7, AC9, AC38 (model part), AC39 | `src/artifactStore.ts`; NEW `src/server/siteModelStore.ts`; `src/server/recorderSessions.ts` | no |
| 3 | `slices/3-site-map-tab.md` | AC10-AC12 | `src/server/index.ts`; `ProjectPage.tsx`; NEW `SiteMapTab.tsx`; NEW `siteMapText.ts`; `ExploreView.tsx` | no |
| 4a | `slices/4a-explore-again-engine.md` | AC8 (engine) | NEW `src/explore/seed.ts`; `map.ts` (one stamp line); `run.ts` (one line); `salesforcePdfTrial.ts` | yes: `run.ts`, `salesforcePdfTrial.ts` |
| 4b | `slices/4b-explore-again-start.md` | AC8 (start path, button) | `recorderSessions.ts`; `index.ts`; `AgenticPage.tsx`; `SiteMapTab.tsx` | no |
| 5 | `slices/5-explored-ir.md` | AC16 (schema), AC19 (library), AC21 | `src/schema/ir.ts`; `src/explore/cases.ts`; `src/server/library.ts` | no |
| 6a | `slices/6a-save-to-suite-server.md` | AC13-AC20 (server) | NEW `src/server/siteCases.ts`; `index.ts` | no |
| 6b | `slices/6b-save-to-suite-web.md` | AC14, AC18, AC19 (UI parts) | `ExploreCases.tsx`; `SiteMapTab.tsx`; `CasePage.tsx` | no |
| 7 | `slices/7-suite-zip.md` | AC22, AC23 | NEW `src/server/suiteZip.ts`; `index.ts`; `SuitePage.tsx` | no |
| 8 | `slices/8-stale-case-marks.md` | AC24 | `siteCases.ts`; `index.ts`; `SuitePage.tsx`; `CasePage.tsx` | no |
| 9 | `slices/9-migration-files.md` | AC34 (files only) | NEW migration `.sql`; NEW `supabase/APPLY-site-model.md` | no |
| 10 | `slices/10-sealed-test-login.md` | AC25, AC26, AC27, AC32, AC33, AC35 | NEW `src/server/projectSecrets.ts`; `library.ts` (export `missingTable`); `index.ts`; NEW `TestLoginCard.tsx` | no |
| 11 | `slices/11-unattended-sign-in.md` | AC26-AC29, AC33, AC35, AC38 | `index.ts` (`startReplay`); `src/stages/replay.ts`; `SuitePage.tsx`; `CasePage.tsx` | no |
| 12 | `slices/12-refused-sign-in-blocked.md` | AC30, AC31 | `src/schema/ir.ts`; `cases.ts`; `siteCases.ts`; `src/stages/executor.ts`; `replay.ts` | no |

AC36, AC37 and AC39 are checked in every slice by the G1 list (section 8.3) and the "must stay green unchanged" test lists in each slice.

Parallelism: run slices one at a time. Slices 2, 3, 4b, 6a, 7, 8 and 10-12 each edit `src/server/index.ts`, and slices 6b, 7, 8 and 11 edit the same web pages; parallel builds would conflict for little gain. Slice 5 depends only on slice 1 and may move earlier if the Foreman wants.

Shared code rule: types and pure functions used by several slices (`SiteModel`, `LoginKey`, `Seen`, `SiteSeed`, `mergeRun`, `seedFrom`, `screenKey`) and the test helper `assertDense` (`tests/siteModelDense.ts`) are all in slice 1; `putStoredJson`/`getStoredJson`/`loadSiteModel` in slice 2; `meta.source` in slice 5 (slice 12 adds only `signIn`); `openProjectSecrets` in slice 10.

## Changes in round 2

Answers to the Product Lead review `reviews/PL-arch-r1.md`. Nothing else changed.

1. One fixed base. "Or rebase slice 4 onto it" is gone (section 4 Order; slice 4a header). The base `<base>` is fixed once before slice 1: 344a396 for "build now", harness-r4's final tip for "after". The same rule now holds in the lines that still assumed a mid-build merge or a literal base: header line, section 3 rule 4, section 4 "Fingerprint" (was "Fingerprint after a merge"), R7, the G1 list (a `BASE=` first line, `"$BASE"` in its git lines, `<base fp>`) and slice 1's done-check.
2. "Ids not renumbered" is a G1 line: `npx vitest run tests/exploreMap.test.ts tests/siteModel.test.ts`, and `git diff --quiet "$BASE" -- tests/exploreMap.test.ts`. It uses the base rather than the literal 344a396 so it stays right if the base is harness-r4's tip; for "build now" it is the same commit. `assertDense` moves to a helper, `tests/siteModelDense.ts`, owned by slice 1 (a `.test.ts` import would run its tests twice). Slices 2 and 4a call it after every merge.
3. Attended replay with a secret input: the password input is on both `SuitePage` and `CasePage` (section 6; slice 11 Files). With no saved and no body value the case ends `blocked`, "Blocked, needs input: <name>.", through `blockedFor` (section 7). The login reasons stay unattended only. The AC27 deviation now says "the page where Run is pressed". Slice 11 test 6 gains the case. `CasePage.tsx` added to row 11 of section 11.
4. Deleted "(phase 3 replaces this with the sealed login)" in section 6.
5. History text lives in `web/src/pages/projects/components/siteMapText.ts` (`historyLine`, no runtime imports, UTC dates). Slice 3 test 5 checks "12 Dec: 3 new screens, 1 stale", "1 new screen", and "seen again" only above 0.
6. "Manual checks for the user" lists in slices 3, 4b, 6b, 7, 8, 10, 11, one line per UI-only AC part from the review. Slice 11 also gets an AC27 line for the new password input. New section 8.4 states the rule.
7. Slice 11's AC38 scan no longer names the site model. Slice 2 gains test 9 (AC38 for the model and the log line) and lists AC38; section 8.2 and section 11 row 2 follow.
8. Slice 4 is split into `4a-explore-again-engine.md` (tests 1-6) and `4b-explore-again-start.md` (old test 7, in its own file `tests/exploreAgainRoute.test.ts`). Slice 6 is split into `6a-save-to-suite-server.md` (tests 1-9) and `6b-save-to-suite-web.md` (manual checks). The old files are removed. Cross-references updated in slices 1, 2, 3, 5, 7, 8 and in sections 4, 8.2 and 11. References to harness-r4's own slices 4-7 are left as they were.

## Changes in round 3

Answers to the Product Lead review `reviews/PL-arch-r2.md`. Nothing else changed.

1. Reload safety for Explore again (section 6 UI; slice 4b Files and manual checks). For `visitor`, AgenticPage starts once, when `startUrl` is first set (a `useRef` guard against StrictMode's double mount), and in the same effect run replaces the hash with `#/agentic/<projectId>` through `history.replaceState`, so a reload or Back/Forward never starts a second explore. `signed-in` keeps its form. Slice 4b gains the manual line "after Explore again starts, reload the page; expect no new explore to start."
2. The seed hand-off is proven (section 8.2; slice 4b tests 2 and 3, same file `tests/exploreAgainRoute.test.ts`). Test 2: the route passes `seed` deep-equal to `seedFrom(model)` to a stubbed `startRecording`; with no model, no `seed` and the "fresh explore" notice in the start options (the route's response is only `{ recordingId }`, so the notice is checked where it travels). Test 3 also passes that notice as `signInNotice` to the real `startRecording` and asserts it lands in the session's `notices`, the state the page polls. Test 3: the real `startRecording` with a spy `runExplore` puts `seed` on `s.pdfRun.seed`, and `runExplore` gets that same object as `run.seed`. One file works because `startRecording` is mocked as a pass-through `vi.fn` that the route tests override once.
3. `screenState` and `savedCaseId` are removed from the suggestions route (section 6 Phase 2 table) and from slice 6a (`suggestionsFor` type, route line). The extra `test_cases` query is gone. Note: `design/save-to-suite.md:82-83` still describes a "Stale screen" and a "Saved" chip built on these fields; that file is outside this brief, so the Foreman should have the Designer drop those two chips.
4. Slice 10 gains three manual lines: AC35 (card text before the migration is applied), AC33 (card text and disabled form without `LLM_KEY_FILE`), AC27 (secret inputs section hidden with the Test site switch off, shown with it on). Its intro line now says the AC35 line is for before the migration and the others for after.
5. Round 4: test 7 in 4a; exact signInNotice key in 4b test 2
