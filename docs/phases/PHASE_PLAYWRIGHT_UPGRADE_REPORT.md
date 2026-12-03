# Playwright 1.49.0 → 1.51.1 (Phase 0 of the saved sign-in plan)

**Branch:** `chore/playwright-1.51` (from `feat/personas` `199d059`), 2026-12-02.

## Why

The saved sign-in plan (`PLAN_SAVED_SESSION.md`) has to save and restore a site's IndexedDB, because
Firebase-style apps keep their login there. In 1.49 `storageState()` has no IndexedDB, and cookies have no
`partitionKey` (checked in 1.49's type definitions). `storageState({ indexedDB: true })` arrived in 1.51.
1.51.1 is the smallest jump that has it.

## What changed

- `package.json` / `package-lock.json`: `@playwright/test` and `playwright` pinned to `1.51.1`.
- `Dockerfile`: base image `mcr.microsoft.com/playwright:v1.49.0-noble` → `v1.51.1-noble`. The tag
  exists in MCR (checked 2026-12-02). Without this change, production would run 1.51.1 against the
  image's 1.49 browsers, because the image skips browser downloads.

## Verified

- An IndexedDB-only login saved with `storageState({ indexedDB: true })` and loaded into a fresh
  context shows signed in; a context without the state shows signed out.
- `tsc --noEmit`: clean.
- Full `vitest`: 3387 passed, 6 failed, 23 skipped (257 files). All 6 failures also fail on 1.49:
  - `appJsProIntake`, `discoveryStrategy`, `liveDomDiscovery` (TD-40 tsx test), `listRunsRace` and
    `proStoryPrompt` fail the same way on 1.49;
  - `lookupLive` is flaky on both versions: run 3 times each, both gave 1 pass and 2 fails.
- No test failed because of the upgrade.

## Not done

- Not deployed. The Docker image was not built here.
- The generator's emitted Playwright surface was not re-run against a live site; only the unit and
  browser tests in the suite ran.
- New 1.51 APIs are not used yet. One worth a look later: DECISIONS.md records that
  `locator.filter({ visible: true })` was a silent no-op on 1.49. 1.51 adds that option, so TD-160
  ("`:visible` narrowing is a no-op") may now be fixable properly. Untested.
