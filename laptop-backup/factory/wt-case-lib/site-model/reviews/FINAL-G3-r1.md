# FINAL G3 Security review r1 — git diff 344a396 b55d50c (discovery/case-library)

## Scope checked
New and changed routes in src/server/index.ts, projectSecrets.ts, siteCases.ts, siteModelStore.ts, suiteZip.ts, artifactStore.ts (putStoredJson/getStoredJson), recorderSessions.ts seed/merge, replay secret wiring, the migration, and the web diff (grep for innerHTML).

## Findings
No high or medium findings.

- Auth/scoping: site-model GET/suggestions/stale-cases are viewer + assertProjectVisible; save-to-suite is tester + assertProjectVisible, and the suite id is checked against the project's suites; test-secrets GET is tester + visible and returns status only; PUT/DELETE are admin (route and again in `change()`); suite zip goes through listSuiteCases/getCaseScript (access checks inside); the explore seed is loaded after assertProjectVisible in POST /api/recordings, and its origin must match the start URL.
- Storage keys: built only from UUID-checked org/project ids and a fixed login enum; put/get also refuse keys outside `site-models/` or with `..`.
- Secrets: values are sealed only through secretStore (`encryptSecret`). No route returns a value. Failure to open is logged without values. Replay registers login and inputs with rememberRunSecrets/rememberRunSecretStrings before the run. Secret needs in saved cases become placeholders and `${env:}` references, and only the input name is stored. The zip `.env.example` holds names only.
- Unattended replay: uses the sealed login, else the environment's, else blocks the case. It never calls resolveCredentialsVia, so it never prompts or waits. Cases whose project is not the first project are blocked (ONE_PROJECT).
- Migration: adds a column to the existing project_signin table (RLS comes from the earlier migration). It adds no grants.
- UI: the diff adds no dangerouslySetInnerHTML or innerHTML.

## Low (notes, non-blocking)
1. src/server/siteCases.ts:652 (staleCaseIds) and :632 query test_cases by project_id only, with no organisation_id filter. The project was already asserted visible in the caller's org and ids are UUIDs, so the risk is low. For defence in depth, add `.eq("organisation_id", orgId)` if the column exists.
2. src/server/index.ts suite download: Content-Disposition uses slugOf(name), which is already safe ([a-z0-9-]).
3. A tester can start an unattended replay that uses the admin-sealed login, but cannot read it. This matches the design (the login exists for unattended runs).
4. The earlier migration's RLS was not re-read in this review. Confirm before apply that project_signin has RLS on and no anon grants.

APPROVE

Note: static review of the diff only. I ran no tests and did not run /security-review. I assumed that existing helpers (assertProjectVisible, library access checks, secretStore, runSecrets scrubbing) behave as documented.
