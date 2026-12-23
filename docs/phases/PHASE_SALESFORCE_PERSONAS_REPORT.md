# Phase report — Salesforce personas sign in through an org connection (SAVED_PERSONAS_ENABLED)

Decision: `DECISIONS.md` D-105. Open items: `TECH_DEBT.md` TD-229 (h) to (m). Builds on
`PHASE_SAVED_PERSONAS_REPORT.md` (D-103).

## What changed

| Area | Change |
|---|---|
| `src/server/projectSecrets.ts` | A saved persona is a typed login OR `{ connectionId }`. `saveTestPersonaConnection`, `savedPersonaConnections` (with the default "Admin" from the project's bound connection), `savedConnectionForPersona`. Status `personas[]` gains optional `connectionId` and `isDefault` |
| `src/server/suiteRunAs.ts` | `planRunAs` takes the persona connections and also returns `caseConnections`; a persona of the other kind blocks the case |
| `src/server/index.ts` | Route `PUT /api/projects/:projectId/test-secrets/personas/:name/connection` (admin; 404 while off). Replay: persona sessions are made and checked before the run starts; cases signed in by a persona or blocked no longer require a run connection; in-test Salesforce personas are filled from saved personas |
| `src/stages/replay.ts` | `caseLogins[i]` may carry `session` instead of `creds`; that case runs inside `withFrontdoor(session)` |
| React | Test login card: "Sign in with Salesforce" per persona and beside the new-persona form, on a Salesforce project; a connection persona shows who it signs in as |
| Tests | `tests/savedPersonas.test.ts` (+10), `tests/personasOrgConnections.test.ts` (+1, real browser), `tests/multiTenancy.test.ts` (+1 route) |

## Rules kept

1. No existing route changed shape; test-secrets status gains optional fields only, and only while the flag is on.
2. Same flag as D-103, default off; off means 404 on the new route and no new field.
3. No `style.css` class names added.
5. No Salesforce password is stored. A persona holds a connection id; the refresh token stays sealed in
   `salesforce_connections`. Minted sign-in URLs are registered as run secrets by the existing `mint()`.
7. Flag-off runs the same replay path: with no persona connection the plan is empty and the run's own connection is
   checked exactly as before.

## Rolling back

Set `SAVED_PERSONAS_ENABLED=false`. Connection personas stay sealed in `project_signin` and are not read. No
migration was added.

## Deliberately not done

See TD-229 (h) to (m): no live org run, the card's button not clicked in a browser, environments (one persona on
several orgs), MFA key for the password method, persona-aware editing.
