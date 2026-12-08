# Slice 1: map-core (wave A, alone)

**Goal:** the pure map model and the scorer. Every later slice imports these types, so they come first.

**Covers:**
- PRD "Remember": screen identity for same-URL steps, transitions, the frontier, trap collapse, path back, blocked branches with an unlock;
- the Sprint 1 score definition;
- coordinator gap 2: grouping repeated pages by template.

## Files
- `src/explore/map.ts`: new. Types and functions exactly as in architecture §5:
  - `newMap`, `observe`, `nextItem`, `pathTo`, `reopen`, `coverage`, `summary`.
- `src/explore/score.ts`: new. The `classify` and score block from `.factory/discovery-s1/baseline.ts:59-104`, made **data-driven from `expected-map.json`**. It must have no Greenleaf regexes:
  - `scoreMap(map: ExploreMap, expected)` and `scoreAppModel(model: AppModel, explorer?: {clicks}, expected)` both return `{screens{found,expected,which}, transitions{found,expected,which,inferred}, duplicates, unsupported[], traps{}, hardPaths{nested, menuOnly, sameUrl}}`.
  - Matching order:
    1. the exact route, plus `sameUrlStep` matched case-insensitively in the entry's `heads`;
    2. a trap `pattern`: `<x>` means one path segment, `?p=a..b` means the query parameter is present;
    3. one expected screen alone under the same parent path at the same depth (`/p/<slug>` → product; `/c/<x>` is ambiguous between fruits and dairy, so it is unsupported).
  - For the map, the primary route is scored. `instances[]` are not entries.
  - Trap `maxEntries` is read from the data. A trap entry within its `maxEntries` is neither a duplicate nor unsupported.
  - `sameUrlStep` matches by word or substring against `heads`. Greenleaf's step h2s sit beside the h1.
- `tests/exploreMap.test.ts`: new. One test.

## Interfaces it must honour
- The architecture §5 signatures, character for character. Slices 3, 4 and 6 build against them in parallel.
- Imports only types from `schema/ir.ts` and `stages/screenMap.ts`, and `labelOverlap` from `stages/screens.ts`. **No Playwright, no node:fs.**
- `suggest.ts` and the web UI import **types only** from this file. `screens.ts` pulls in `node:crypto`, so nothing in `web/` may import map.ts at runtime.

## The one check
`tests/exploreMap.test.ts`. It feeds `observe()` a scripted Greenleaf-shaped sequence of hand-written `ScreenFacts`:
- home;
- Account menu open → Orders;
- /c/fruits → citrus → /p/orange-1kg;
- /c/dairy, then ?page=2, then /p/milk;
- /checkout Cart → Delivery, with the recipient fields revealed → Payment → Confirmation;
- Next month clicked twice;
- `/account/orders` with no orders, and `/account/addresses`, both reached from the menu, with fewer than 3 main controls;
- `/search` with product links that are a subset of home's.

It asserts:
- the four checkout steps are 4 entries, and the recipient reveal is a `reveal` state on Delivery, not an entry;
- `/c/dairy?page=2` and the second product add no entry. The product entry has a `template` and 1 instance;
- the calendar adds 0 entries, and its day buttons give one frontier item;
- Orders, Addresses and Search each stay their own entry. The template rule must not merge them;
- `scoreMap(map, greenleaf expected-map.json)` gives `duplicates 0`, `unsupported []`, `hardPaths.sameUrl` 4/4 and `menuOnly` reached.

## Demo outcome
None (pure). The test output is the demo.

## Must NOT build
Anything that touches a browser, disk, the loop or the UI. No suggestion logic.
