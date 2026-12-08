# Slice 10: sealed test login and secret inputs on the project page

- Phase 3. After slice 9 AND the user's yes on the SQL. Works with the migration unapplied ("not available yet").
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 7 ("Sealed store", "Missing sealing key"), section 6 (Phase 3 routes, TestLoginCard), section 9 (security rules). PRD AC25-AC27, AC32, AC33, AC35.

## Goal

A project admin saves a test login (username, password, optional fixed SMS code) and, on a Test-site project, secret test inputs. All are sealed together into `project_signin.sealed`. The page only ever shows "saved on <date>" with Replace and Remove.

## Visible outcome

Project page, Overview: a "Test login" card. Save -> "Saved on 8 Dec" + Replace + Remove. On a server without `LLM_KEY_FILE`: "Sealed logins are not set up on this server." Before the migration is applied: "Not available yet: the database update for saved test logins is not applied."

## ACs covered

AC25, AC26 (storage side), AC27 (save side), AC32, AC33 (save side), AC35.

## Files you may touch

- NEW `src/server/projectSecrets.ts`: the functions in architecture section 7. One `encryptSecret` per save over the whole JSON. Reads select `sealed` explicitly. `missingTable(e) || e.code === "42703"` -> `available: false`. Admin role + `assertProjectVisible` for writes, as `setProjectSignIn` (`src/server/library.ts:1198-1227`). Salesforce project (has a `salesforce-connection` row): login refused 400 "This project signs in with its Salesforce connection."; inputs allowed under the Test-site rule. Test site from `testSiteSetting` (`src/kb/projectMap.ts:606-641`).
- EDIT `src/server/library.ts`: export `missingTable` (today file-private, `:1141`) so `projectSecrets.ts` reuses it. Nothing else.
- EDIT `src/server/index.ts`: the five `/api/projects/:projectId/test-secrets...` routes from architecture section 6. Bodies via zod (username, password max 200; smsCode max 20, digits; input name max 120; value max 500). Responses are status objects only.
- NEW `web/src/pages/projects/components/TestLoginCard.tsx`, rendered next to `SignInCard` on the Overview tab for admins.
- NEW `tests/projectSecrets.test.ts`.

## Interfaces you must honour

- `openProjectSecrets` is exported for slice 11 and is NEVER called by a route that returns its result.
- Only the `sealed` column holds secrets (AC26). `custodyFromEnv()` only; no new env var.

## Must NOT

- Change `boundProjectSignIn`, `setProjectSignIn`, `clearProjectSignIn` behaviour, or Salesforce OAuth (`src/server/salesforceOAuth.ts`).
- Use the login anywhere yet (slice 11).
- Apply the migration or connect to a database.
- Touch `src/agent/**`, `skills/**`, `src/bench/**`, existing migrations.

## Tests to add (`tests/projectSecrets.test.ts`)

Fake Supabase client capturing upserts; `LLM_KEY_FILE` set to a temp 32-byte key file inside the test and restored after.
1. AC25: after save, GET returns `login.savedAt` and no `username`/`password`/`smsCode`; no route response (all five) contains the fixed fake values.
2. AC26: the captured upsert has `sealed` with `ct`, `iv`, `tag`, `custody`; the row JSON (latin1) contains none of the plaintext values; `decryptSecret` of it gives back login and inputs together.
3. AC27: saving an input with Test site off -> 400 with the plain reason; on -> saved. A Salesforce row keeps `kind: "salesforce-connection"` and gains `sealed` for inputs; a login save there -> 400.
4. AC33: `LLM_KEY_FILE` unset -> save 503 "Sealed logins are not set up on this server"; GET says `sealing: false`; nothing thrown.
5. AC35: a client whose select errors with `42703` (or `PGRST205`) -> GET `available: false`, save 503 "not available yet"; no crash.
6. Remove login on a `credentials-form` row with no inputs -> row deleted; with inputs -> `sealed` re-sealed without the login.
7. Viewer/tester role cannot write (403).

### Manual checks for the user

Run at G5 by the user against live storage (architecture 8.4). The factory does not run these. The AC35 line is for before the migration is applied; the others for after.
- AC35: before the migration is applied, open a project's Overview as an admin. Expect the "Test login" card to show "Not available yet: the database update for saved test logins is not applied." This is the state at G5 unless the SQL has been applied, so this check can always be run.
- AC33: on a server without `LLM_KEY_FILE`, open a project's Overview as an admin. Expect the card to show "Sealed logins are not set up on this server." and the form to be disabled.
- AC27: on a project with the Test site switch off, expect no secret inputs section on the card. Turn the switch on and reload: expect the section to show.
- AC25: as an admin, on a non-Salesforce project's Overview, fill the "Test login" card (username, password, optional SMS code) and press Save. Expect the fields to clear and the card to show only "Saved on <date>" with "Replace" and "Remove"; reload the page and expect the same, never the values.

## Done-check

```sh
npx vitest run tests/projectSecrets.test.ts
npx vitest run tests/projectSignIn.test.ts
npx vitest run tests/library.test.ts
npm run web:typecheck
npm run web:build
```
Then the full G1 list (architecture 8.3).
