# Slice 6a: Suggest and Save to suite, the server

- Phase 2. After slices 3 and 5. With slice 6b, this replaces round 1's slice 6.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (Phase 2 routes, save rules, `meta.source`, `suggestionKey`). PRD AC13-AC20. Case library answers in `settings.md`.

## Goal

Two routes: one lists cases suggested from the stored model (no AI, no browser); the other stores picked suggestions as library cases (a new version if saved before), in a picked suite, a new suite, or no suite. No UI in this slice (slice 6b).

## Visible outcome

`npx vitest run tests/siteCases.test.ts` shows two picks saved into a new suite with feature "Explored: <screen>", a second save of one of them adding version 2 with no duplicate, and 0 model calls.

## ACs covered

AC13, AC14 (server part), AC15, AC16 (writing `meta.source`), AC17, AC18 (server part), AC19 (note + source run id), AC20.

## Files you may touch

- NEW `src/server/siteCases.ts`:
  ```ts
  export function suggestionKey(model: SiteModel, s: Suggestion): string;   // "<prefix>:<12 hex>", from content keys (architecture section 6)
  export function suggestionsFor(model: SiteModel): (Suggestion & { key: string })[];
  export async function saveSuggestions(userId, orgId, role, projectId, body: SaveBody, deps?): Promise<{ saved: Saved[]; refused: Refused[] }>;
  ```
  `saveSuggestions` follows the save rules in architecture section 6 exactly: rebuild by key from the stored model; placeholder only for secret needs (never stored); `caseIr`; then set `meta.feature = "Explored: <screen label>"`, `meta.sourcePrompt = "Explored on <host> on <date>: <suggestion title>"`, `meta.source = { kind: "explore", key, screen, revision, login, secretInput? }`; dedupe by `ir->meta->source->>key` in the same project -> `updateCase` else `saveCaseFromIr({ sourceRunId, changeNote })`; suite filing; per-pick refusal, never a crash.
- EDIT `src/server/index.ts`: `GET /api/projects/:projectId/site-model/suggestions?login=` (viewer; returns `{ revision, suggestions }` from `suggestionsFor`, with no `test_cases` query) and `POST /api/projects/:projectId/site-model/cases` (tester; zod body: `login`, `picks` max 100, each `key` max 80 and `inputs` record of strings max 500; `suite` one of `{ id }`, `{ newName }` max 120, `null`).
- NEW `tests/siteCases.test.ts`.

## Interfaces you must honour

- Reuse `suggest`, `caseIr`, `saveCaseFromIr`, `updateCase`, `createSuite`, `addCaseToSuite`, `listSuites`. No new table, no migration.
- A suggestion from the request body is never trusted; only its key.
- Secret values never enter the IR, the request log or the response.

## Must NOT

- Edit any web file (slice 6b).
- Change `suggest()` or the run-based routes `/api/explore/:runId/cases*`.
- Add the zip, stale chips or Run unattended (slices 7, 8, 11).
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/siteCases.test.ts`)

Fake Supabase client (capture inserts/updates/selects) and `src/artifactStore.js` mocked; `vi.mock("../src/llm/client.js")`.
1. AC13: the suggestions route reads the stored model, not a run; `llm` is called 0 times; no browser is launched (mock `playwright`'s `chromium.launch` and assert 0 calls).
2. AC14: only picked keys are saved; a pick with a missing non-secret need is refused `needs <name>`; a pick whose `caseIr` throws is refused with that message; other picks still save.
3. AC15: a save inserts one `test_cases` row and one `test_case_versions` row; no run is started.
4. AC16/AC20: the saved IR has `meta.source` with `kind`, `key`, `screen`, `revision`, `login`; `meta.feature` starts "Explored: "; the title is the suggestion title; `sourcePrompt` does not say "Recorded".
5. AC16: `key` does not contain `s<digit>`/`t<digit>`/`i<digit>` ids; it is equal for two models whose numbering differs.
6. AC17: saving the same key twice -> second call goes through `updateCase` (version 2), no second insert; a model with a new revision but the same key -> same case.
7. AC18: `{ newName }` creates the suite first and files the case; `null` files nothing; `{ id }` of a suite in another project is refused by `addCaseToSuite`.
8. AC19: `source_run_id` equals `screens[screenKey].lastRun`; the version-1 note names the suggestion and its screens.
9. A secret need: the saved IR holds `${env:TEST_SECRET_INPUT}`, `meta.source.secretInput` is the need name, and the placeholder string appears nowhere in the IR.

## Done-check

```sh
npx vitest run tests/siteCases.test.ts
npx vitest run tests/exploreCaseIr.test.ts
npx vitest run tests/library.test.ts
npx vitest run tests/exploreCases.test.ts
```
Then the full G1 list (architecture 8.3).
