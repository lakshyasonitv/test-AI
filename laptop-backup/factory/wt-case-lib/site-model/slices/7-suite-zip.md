# Slice 7: Download suite zip, and 0-call replay proof

- Phase 2. After slice 6b.
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 6 (zip). PRD AC22, AC23.

## Goal

A suite downloads as one zip of runnable Playwright specs with an env example that lists variable names only. A test proves a saved explored case replays with 0 model calls.

## Visible outcome

Suite page -> "Download suite" saves `<suite>.zip` with `tests/01-<slug>.spec.ts`…, `playwright.config.ts`, `.env.example` (`TEST_USERNAME=`, `TEST_PASSWORD=`, …).

## ACs covered

AC22, AC23.

## Files you may touch

- NEW `src/server/suiteZip.ts`:
  ```ts
  export function zipStored(files: { name: string; data: Buffer }[]): Buffer;   // stored (method 0) zip: local headers, central directory, end record; CRC32 by table
  export function envExample(specs: string[]): string;                          // sorted unique NAME= lines for every process.env.NAME the specs read
  export async function suiteZip(userId, orgId, role, suiteId): Promise<{ name: string; zip: Buffer }>;
  ```
  `suiteZip`: `listSuiteCases` (access check inside), then `getCaseScript` per case (same bytes as "Download .spec.ts"), names `tests/<nn>-<slug>.spec.ts` (slug: lowercase a-z0-9 and `-`, max 60), a fixed `playwright.config.ts` (testDir `tests`, no values), and `.env.example`. File names are built only from the slug and index.
- EDIT `src/server/index.ts`: `GET /api/suites/:suiteId/download` (viewer) -> `application/zip`, `Content-Disposition: attachment; filename="<slug>.zip"`.
- EDIT `web/src/pages/suite/SuitePage.tsx`: a "Download suite" link (`download` attribute) next to "Run all".
- NEW `tests/suiteZip.test.ts`.

## Interfaces you must honour

- No new dependency. No secret value is ever read to build the zip.

## Must NOT

- Change `getCaseScript`, `generateSpec` or the per-case download.
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, migrations.

## Tests to add (`tests/suiteZip.test.ts`)

1. `zipStored` round trip: a tiny reader written in the test (parse local headers, check CRC32 with the same table) gets back the exact files.
2. AC22: a suite of two cases (fake library returning two specs that read `process.env.TEST_USERNAME`, `TEST_PASSWORD`, `TEST_SECRET_INPUT`): the zip has exactly `tests/01-*.spec.ts`, `tests/02-*.spec.ts`, `playwright.config.ts`, `.env.example`; `.env.example` lines are exactly `NAME=` with nothing after `=`.
3. AC22/AC38: seed `process.env.TEST_PASSWORD = "S3cr3t-Login-7781"` and a sealed-looking string in the test; the zip bytes (latin1) contain neither.
4. A case title with `../` and quotes gives a safe slug.
5. AC23: a saved explored IR (built with `caseIr` from the Greenleaf fixture map + `meta.source`), `runReplay` with `runSpec` mocked to pass, `REPLAY_REGROUND` unset, `vi.mock("../src/llm/client.js")`: `llm` called 0 times and `08-llm-usage.json` (if written) has `calls: 0`.

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these.
- AC22: open a suite that holds explored cases and press "Download suite". Expect the browser to save `<suite>.zip`; inside are `tests/01-<slug>.spec.ts`…, `playwright.config.ts` and `.env.example`, whose lines are `NAME=` with nothing after `=`.

## Done-check

```sh
npx vitest run tests/suiteZip.test.ts
npx vitest run tests/library.test.ts
npx vitest run tests/replayReground.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
