# Slice 5: explored IR (schema field, path safety, source run id)

- Phase 2. After slice 1 (independent of slices 2-4b; can be built right after slice 1 if the Foreman wants).
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (Phase 2, `meta.source`), section 4 (cases.ts row), R10. PRD AC16, AC19, AC21.

## Goal

The library can hold explored cases safely: the IR schema keeps `meta.source`, `caseIr` refuses a case whose path would replay an earlier order, and `saveCaseFromIr` can record the explore run it came from.

## Visible outcome

A "Reach Thank you page" suggestion whose path goes through "Place order" is refused with "replays an earlier order" (in "Run selected" today and in Save to suite from slice 6a). Nothing else changes for users yet.

## ACs covered

AC16 (schema), AC19 (library part: `source_run_id`), AC21.

## Files you may touch

- EDIT `src/schema/ir.ts`: `meta.source` exactly as architecture section 6, WITHOUT the `signIn` member (slice 12 adds it). Optional, so old IRs parse.
- EDIT `src/explore/cases.ts`, `caseIr` only: before building steps, `const p = pathTo(map, s.path)`; if `"blockedBy" in p` throw `new Error("replays an earlier order")`. A `flow:` suggestion's own commit is its own step, not on the path to `s.path` (its path is `t.from`), so it stays allowed.
- EDIT `src/server/library.ts`: `saveCaseFromIr` opts gain `sourceRunId?: string`, written to `source_run_id` (today `null`, `:697`). Validate with the run-id shape (`/^[\dT-]+Z-[0-9a-f]{8}$/`) or drop it.
- NEW `tests/exploreCaseIr.test.ts`.

## Interfaces you must honour

- `caseIr` signature unchanged. Labels (`meta.feature`, `sourcePrompt`) are NOT changed here (slice 6a sets them after `caseIr` returns), so "Run selected" cases keep today's labels (AC37).
- `parseIr` strips unknown keys; only the declared `source` shape survives.

## Must NOT

- Change `suggest()`, `runExploreCases`, the explore routes, or any web file.
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/exploreCaseIr.test.ts`)

1. AC16: an IR with `meta.source` survives `parseIr` with every member; an IR without it still parses; an extra unknown member inside `source` is stripped.
2. AC21: a map where screen C is reached from B through a transition with `commits: true`; `caseIr` for `reach:<C>` throws "replays an earlier order". A `flow:<C>` suggestion (its own last move commits) still builds.
3. AC21 matches `pathTo`: for every entry of `tests/fixtures/explore-greenleaf-map.json`, `caseIr` refuses exactly when `pathTo` returns `blockedBy` (read-only fixture).
4. AC19: `saveCaseFromIr(..., { sourceRunId })` inserts `source_run_id` = that id (fake client capturing the insert, as `tests/library.test.ts` does); without it, `null` as before; a malformed id is dropped.

## Done-check

```sh
npx vitest run tests/exploreCaseIr.test.ts
npx vitest run tests/exploreCases.test.ts
npx vitest run tests/exploreSuggest.test.ts
npx vitest run tests/library.test.ts
```
`tests/exploreCases.test.ts` must stay green UNCHANGED (R10). Then the full G1 list (architecture 8.3).
