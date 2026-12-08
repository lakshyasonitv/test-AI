# Slice 1: site model core (pure)

- Phase 1. First slice. Foundation: every later slice imports these types and functions.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: `.factory/site-model/architecture.md` sections 3 and 5. PRD AC2-AC6, AC8, AC9.

## Goal

A pure module that turns an explore run's map into a per-project, per-login site model: content keys next to ids, seen dates, active/stale, a revision, and a merge that never renumbers or deletes. No disk, no network, no browser.

## Visible outcome

`npx vitest run tests/siteModel.test.ts` shows, among others: "two maps with different s/t numbering give the same content keys and the same revision", "a complete re-explore marks the unseen screen stale", "a run that stopped early marks nothing stale", "a visitor-seeded run that ended signed in is skipped".

## ACs covered

AC2 (login key part), AC3, AC4, AC5, AC6, AC8 (merge part: seen = matched in this run), AC9 (merge part).

## Files you may touch

- NEW `src/explore/siteModel.ts`. Exports (section 5 of the architecture is the spec):
  - `type LoginKey`, `interface Seen`, `interface SiteModel`, `interface SiteSeed`
  - `loginKey(role: string): LoginKey | null`
  - `screenKey(e: MapEntry): string`, `moveKey(t: Transition, fromKey: string, toKey: string): string`
  - `revision(m: Pick<SiteModel, "screens" | "moves">): string`
  - `mergeRun(model: SiteModel | null, run: ExploreMap, ctx: { orgId: string; projectId: string; at: string }): { model: SiteModel } | { skipped: string }`
  - `seedFrom(model: SiteModel): SiteSeed` (entry ids whose screen is `active`; the map as stored)
- EDIT `src/explore/map.ts`, types only (no behaviour change in this slice):
  - `MapEntry.contentKey?: string`, `MapEntry.shotRun?: string`
  - `ScreenState.shotRun?: string`
  - `Transition.contentKey?: string`
  - `ExploreMap.seed?: { login: "visitor" | "signed-in"; revision: string; transitions: number; seen: string[]; unchecked: string[] }`
- NEW `tests/siteModel.test.ts`.
- NEW `tests/siteModelDense.ts`, a helper, not a test file (vitest runs only `tests/**/*.test.ts`, `vitest.config.ts:7-9`, so it never runs alone): `export function assertDense(model: SiteModel): void`. It checks entries are exactly `s1..sN`, transitions `t1..tN`, frontier items `i1..iN`, in array order, with no gap or repeat, and throws naming the first bad id. Slices 2 and 4a import it; they must not copy it.

## Interfaces you must honour

- Section 5 merge rules 0-12, the content key recipe, the revision recipe, the dense-id invariant.
- `loginKey` maps exactly the three literals at `src/explore/run.ts:199, 270, 297`.
- Never change `id`, frontier `key`, or numbering in `observe()`.

## Must NOT

- Touch `observe()` behaviour (slice 4a adds the one stamp line), any server, web or storage file.
- Touch `skills/**`, `src/agent/**`, `src/bench/**`, `src/llm/**`, `supabase/**`.
- Add a dependency.

## Tests to add (`tests/siteModel.test.ts`)

Build maps by hand or with `newMap` + `observe` as `tests/exploreMap.test.ts:18-19` does.
1. AC3/AC4: two maps of the same three pages observed in a different order (so `s`/`t` numbering differs) give the same set of `screenKey`s and, after `mergeRun(null, ...)`, the same `revision`.
2. AC3: a key does not change when only ids, shot paths or `revealedBy` fields differ; it changes when a heading or a base field name changes.
3. AC5: first merge sets `firstSeen = lastSeen = at`, `seenCount 1`, `active`. Second merge of another run at a later `at` that sees the screen: `lastSeen` moves, `seenCount 2`, `firstSeen` kept. The same run id merged twice counts once and keeps one history line.
4. AC6: same keys -> same revision; add one screen or one move -> revision changes; remove (stale does not remove) -> unchanged.
5. AC8 merge part: a seeded run (`run.seed.seen` lists only some copied ids) marks only those as seen; the others keep their dates.
6. Stale: a run with `stop: "complete"` that does not see a model screen inside its scope marks it `stale`; a screen outside `run.scope` and a screen in `run.seed.unchecked` stay `active`; a move touching a stale screen is `stale`; nothing is deleted.
7. AC9: the same run with `stop` set to each of `budget_turns`, `budget_time`, `budget_calls`, `stopped`, `stuck_repeatedly`, and undefined marks nothing stale, but still adds new screens and updates seen ones.
8. Unseeded remap: merge run B (numbering differs, one new screen, one state with `revealedBy`, a frontier item with key `C|s2|main|...`) into model A; the new screen gets the next model id; state ids, `revealedBy`, `by`, item `entry`/`into`/key segments are remapped; dense-id invariant holds.
9. Rule 0 guards: other origin -> `{ skipped }`; seeded `visitor` run whose role is "Signed in by you" -> `{ skipped }`; role "Something else" -> `{ skipped }`.
10. AC2: `loginKey` for the three literals; plus a test that reads `src/explore/run.ts` as text and asserts the three literals are still present.
11. Duplicate key inside one map gets `~2`.
12. After every merge in this file: `assertDense(model)` from `tests/siteModelDense.ts` (entries `s1..sN`, transitions `t1..tN`, frontier `i1..iN`, in order).

## Done-check

```sh
npx vitest run tests/siteModel.test.ts
npx vitest run tests/exploreMap.test.ts
npx vitest run tests/exploreSuggest.test.ts
```
Then the full G1 list in architecture section 8.3 (the ids-not-renumbered lines, full suite sequential, typecheck, offline bench 81/81 with `agent <base fp>`, the fingerprint one-liner, `git diff --stat <base> -- skills src/agent` empty). If `<base>` is harness-r4's final tip, write its `<base fp>` into this slice's report.
