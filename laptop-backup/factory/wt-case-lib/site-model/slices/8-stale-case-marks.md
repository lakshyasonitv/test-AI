# Slice 8: "check this case" on stale screens

- Phase 2. Last phase-2 slice. After slice 6b.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (`stale-cases` route, SuitePage and CasePage chips). PRD AC24.

## Goal

A saved explored case whose screen is now `stale` in its login's model shows "check this case" on the suite and case pages. Nothing is deleted.

## Visible outcome

After an Explore again that staled a screen, the suite page row and the case page show a "check this case" chip with the tooltip "The screen this case tests was not found in the last full explore."

## ACs covered

AC24.

## Files you may touch

- EDIT `src/server/siteCases.ts`: `export async function staleCaseIds(orgId, projectId, deps?): Promise<string[]>`: select `id, ir` of the project's cases where `ir->meta->source->>kind = 'explore'`, load each login's model once, return ids whose `meta.source.screen` is `stale` there. A missing model or screen -> not stale.
- EDIT `src/server/index.ts`: `GET /api/projects/:projectId/site-model/stale-cases` (viewer, `assertProjectVisible`) -> `{ caseIds }`.
- EDIT `web/src/pages/suite/SuitePage.tsx`: fetch once per load; chip on matching rows.
- EDIT `web/src/pages/case/CasePage.tsx`: the same chip in the header when the case id is in the list.
- NEW `tests/staleCases.test.ts`.

## Must NOT

- Delete, hide or change any case or version.
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/staleCases.test.ts`)

1. AC24: two explored cases on screens A (active) and B (stale) -> `[caseB]`.
2. A recorded case (no `meta.source`) and an explored case whose model is missing -> not listed.
3. Cases of another project are never read (assert the query filters by `project_id`).
4. The route answers 404 for a project the caller cannot see, before any bucket read.

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC24: after an "Explore again" that finished normally and marked a screen stale, open the suite page that holds a case saved from that screen, then that case's page. Expect a "check this case" chip on its row and in the case header, with the tooltip "The screen this case tests was not found in the last full explore."; cases on active screens show no chip; nothing is deleted.

## Done-check

```sh
npx vitest run tests/staleCases.test.ts
npx vitest run tests/siteCases.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
