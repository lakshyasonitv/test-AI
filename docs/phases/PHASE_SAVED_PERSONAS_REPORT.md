# Phase report — Saved persona logins and suite "Run as" (SAVED_PERSONAS_ENABLED)

Decision: `DECISIONS.md` D-103. Open items: `TECH_DEBT.md` TD-229.

## What changed

| Area | Change |
|---|---|
| `src/server/projectSecrets.ts` | `personas` inside the existing sealed project secrets; `saveTestPersona`, `removeTestPersona`, `savedPersonaLogins` (server only), `savedLoginForPersona` (slug match); status gains optional `personas` (names and dates) when the flag is on |
| `src/server/suiteRunAs.ts` (new) | `suiteRunAs`, `setSuiteRunAs` (`suite_cases.run_as`), and `planRunAs`: which case gets which saved login, which is blocked |
| `src/server/index.ts` | Routes `PUT/DELETE /api/projects/:projectId/test-secrets/personas/:name` (admin), `GET /api/suites/:suiteId/run-as` (viewer), `PUT /api/suites/:suiteId/cases/:caseId/run-as` (tester); all 404 while off. Replay fills persona slots from saved logins (unattended too), passes per-case logins, registers every saved login for scrubbing. `/api/health` gains `savedPersonas: true` when on. Flag added to `BOOLEAN_ENV_FLAGS` |
| `src/stages/replay.ts` | Loop body is now `runCase(i)`; optional `caseLogins` gives a case its own login and switches to persona lanes; results stay in run order; `persona` on events and results |
| `src/stages/suiteRunner.ts` | `persona` on `CaseRunResult` / summary cases (optional), `inCaseSlot`, `personaLaneLimit`, `personaLanes` |
| `supabase/migrations/20261218120000_suite_cases_run_as.sql` | Nullable `suite_cases.run_as` (a name). Written, not applied |
| React | Test login card: "Persona logins" section. Suite page: "Run as" picker per case and "runs as X" |
| Tests | `tests/savedPersonas.test.ts` (13); `multiTenancy.test.ts` gains the 4 routes |

## Rules kept

1. No existing route changed shape; status and summaries gain optional fields only.
2. Off by default; off means 404 on the new routes and no new fields.
3. No `style.css` class names added; existing classes reused.
5. Logins sealed with `secretStore`; never returned, never logged; traces off for a case using one.
7. Flag-off runs the same replay path; with no Run-as the loop is the plain sequential one.

## Rolling back

Set `SAVED_PERSONAS_ENABLED=false`. Saved persona logins stay sealed in `project_signin` and are simply not read.
The `run_as` column is nullable and ignored while off; drop it with
`alter table public.suite_cases drop column run_as;` if wanted.

## Deliberately not done

See TD-229: no live-org run, migration not applied, classic UI screens, cross-project replays.
