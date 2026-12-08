# Slice 6b: Suggest, tick, Save to suite, the web

- Phase 2. After slice 6a. With slice 6a, this replaces round 1's slice 6.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (Phase 2 UI), section 9 (React rules). PRD AC14, AC18, AC19. Case library answers in `settings.md`.

## Goal

From the Site map tab, "Suggest cases" lists the suggestions from slice 6a's route, the person ticks some, and "Save to suite" posts them to slice 6a's save route. The case page links a saved explored case to its explore run.

## Visible outcome

Site map tab -> "Suggest cases" -> tick two -> pick "New suite…" ("Explored: shop.example" prefilled) -> "Save to suite": both appear in that suite with feature "Explored: <screen>"; the case page shows "From explore run <id>". Saving one of them again adds version 2, no duplicate.

## ACs covered

AC14 (UI part), AC18 (UI part), AC19 (link).

## Files you may touch

- EDIT `web/src/pages/agentic/components/ExploreCases.tsx`: optional prop `save?: { projectId: string; login: LoginKey; host: string }`. In save mode: list from the suggestions route (keys, not ids); nothing ticked; non-secret needs as inputs; secret needs show "asked at replay or saved on the project page" (no input); suite picker (`/api/suites?projectId=`, "New suite…" + name box prefilled `Explored: <host>`, "No suite"); "Save to suite"; result list (saved with link `#/projects/<p>/cases/<id>`, "version N" when not created; refused with reason). Run mode (no `save` prop) unchanged.
- EDIT `web/src/pages/projects/components/SiteMapTab.tsx`: "Suggest cases" toggles `ExploreCases` in save mode.
- EDIT `web/src/pages/case/CasePage.tsx`: when `ir.meta.source?.kind === "explore"` and `sourceRunId`: a "From explore run <id>" link to `#/runs/<id>`.

## Interfaces you must honour

- The two routes and body shapes from slice 6a (architecture section 6). Keys come from the route; the web never builds a key.

## Must NOT

- Value-import `src/server/siteCases.ts` or `src/explore/siteModel.ts` into web code (`import type` only).
- Edit `src/server/siteCases.ts` or the routes (slice 6a).
- Change `ExploreCases` run mode, "Run selected" or "Replay saved cases".
- Add the zip, stale chips or Run unattended (slices 7, 8, 11).
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add

No new test file: there is no web test runner (`vitest.config.ts:7-9`, architecture 8.4). Run mode of `ExploreCases` stays covered by `tests/exploreCases.test.ts`, unchanged.

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC14: on the Site map tab press "Suggest cases". Expect nothing ticked. Tick a suggestion with a non-secret need: expect its input box to show before you press "Save to suite". Leave it empty and press "Save to suite": expect it refused with "needs <name>" and not saved. A secret need shows "asked at replay or saved on the project page" and no input box.
- AC18: open the suite picker. Expect the project's suites, "New suite…" with a name box prefilled "Explored: <host>", and "No suite". Save with "New suite…": the new suite appears on the suites list holding the case. Save with "No suite": the case is saved and filed in no suite.
- AC19: open the page of a case saved from the Site map. Expect "From explore run <id>"; clicking it opens `#/runs/<id>`.

## Done-check

```sh
npx vitest run tests/siteCases.test.ts
npx vitest run tests/exploreCases.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
