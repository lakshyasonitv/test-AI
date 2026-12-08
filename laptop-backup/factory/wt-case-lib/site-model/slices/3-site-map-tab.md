# Slice 3: the Site map tab

- Phase 1. After slice 2.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (Phase 1 routes and UI). PRD AC10-AC12.

## Goal

The project page has a "Site map" tab that loads the stored model by project (not by run) and shows it, also after a restart with an empty `runs/` folder.

## Visible outcome

Open a project, press "Site map": screens grouped by route, each with fields, buttons, how to reach it, the screenshot, "last seen 12 Dec" and a "stale" mark where it applies, and history lines such as "12 Dec: 3 new screens, 1 stale". A project with no model shows "No site map yet." and "Explore this site".

## ACs covered

AC10, AC11, AC12.

## Files you may touch

- EDIT `src/server/index.ts`: `GET /api/projects/:projectId/site-model?login=` (viewer). `assertProjectVisible` first; `login` must be `visitor` | `signed-in` (default: the first that exists, visitor first). Returns `{ model: SiteModel | null, logins: LoginKey[] }`. When `siteModelOn` is false: `{ model: null, logins: [] }`, 200.
- EDIT `web/src/pages/projects/ProjectPage.tsx`: a tab row "Overview" / "Site map"; `?tab=map` in the hash keeps it on reload. Overview renders today's cards unchanged.
- NEW `web/src/pages/projects/components/SiteMapTab.tsx`: loads the route; login switch (only existing logins); history lines, newest first, each from `historyLine`; renders `ExploreView` with the `model` prop; empty state with a link "Explore this site" to `#/agentic/<projectId>`. The "Explore again" button is NOT in this slice (slice 4b).
- NEW `web/src/pages/projects/components/siteMapText.ts`, node-free and React-free (no runtime imports at all, so vitest in the node environment can import it): `export function historyLine(h: { at: string; added: number; stale: number; seenAgain: number }): string`. Text: `<D MMM>: <added> new screen(s), <stale> stale`, then `, <seenAgain> seen again` only when `seenAgain > 0`. "screen" is singular when `added === 1`. The date is formatted in UTC (`toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })`) so the text does not depend on the machine's time zone. Do NOT put it in `src/explore/siteModel.ts` (that file uses `node:crypto`; web may only import its types, architecture section 9).
- EDIT `web/src/pages/agentic/components/ExploreView.tsx`: optional prop `model?: { map: ExploreMap; screens: Record<string, Seen> }`. With it: groups come from `model.map.entries` (by route), each entry button shows "last seen <date>" and "stale" when its screen is stale; `Detail` uses `e.shotRun ?? map.runId` for the entry shot and `s.shotRun ?? e.shotRun ?? map.runId` for state shots; model turns are not fetched. Without the prop: exactly today's behaviour.
- EDIT `web/src/pages/record/recorderApi.ts` (or `web/src/lib/api.ts`, whichever holds project calls): one `getSiteModel(projectId, login?)`.
- NEW `tests/siteMapRoute.test.ts`.

## Interfaces you must honour

- The route shape above; `SiteModel`, `Seen` from `src/explore/siteModel.ts` (web imports the type the way ExploreView already imports `src/explore/map`).
- Screenshots go through the existing guarded `/runs/:runId/*` route, which restores from the bucket (`src/server/index.ts:256-270`). No new file route.

## Must NOT

- Value-import anything from `src/explore/siteModel.ts` or `src/server/**` into web code: `import type` only (architecture section 9).

- Change the live (by-run) ExploreView behaviour or `ExploreCases`.
- Add "Explore again", suggestions or save (slices 4b, 6a and 6b).
- Touch `src/explore/run.ts`, `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/siteMapRoute.test.ts`)

Route tests with supertest the way existing route tests build the app (find one with `grep -l "supertest" tests`), with `src/artifactStore.js` and `assertProjectVisible` stubbed.
1. AC10: a stored model is returned for `login=visitor`; `logins` lists only stored logins; a bad `login` -> 400.
2. AC11: with a temp empty `runs/` (no run folder) the route still returns the model (it comes from the fake bucket), and `GET /runs/<shotRun>/explore/shots/1.jpg` calls the mocked `ensureRunLocal` for that run.
3. AC12: no model -> 200 `{ model: null }`, not 4xx/5xx.
4. A project the caller cannot see -> 404 from `assertProjectVisible`, and no bucket read happened.
5. AC10 history text, importing `historyLine` from `web/src/pages/projects/components/siteMapText.ts`: `{ at: "2026-12-12T10:00:00Z", added: 3, stale: 1, seenAgain: 0 }` -> `"12 Dec: 3 new screens, 1 stale"`; `added: 1` -> `"12 Dec: 1 new screen, 1 stale"`; `seenAgain: 5` -> the line ends `", 5 seen again"`; `seenAgain: 0` -> no "seen again".

Web: `npm run web:typecheck`.

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC10: on a project with at least one explore since this slice, open the project and press "Site map". Expect screens grouped by route; each shows its fields, buttons, how to reach it, its screenshot and "last seen <date>"; a screen not found in the last full explore shows "stale"; history lines read like "12 Dec: 3 new screens, 1 stale".
- AC12: open a project with no explore yet and press "Site map". Expect "No site map yet." and an "Explore this site" link that opens `#/agentic/<projectId>`.

## Done-check

```sh
npx vitest run tests/siteMapRoute.test.ts
npx vitest run tests/siteModelStore.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
