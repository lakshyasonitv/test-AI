# Personas: each suite case signs in as its own user, in its own browser (D-89, PERSONAS_ENABLED)

*2026-12-08 · branch `vaibhav/friendly-euler-absxxa` · Phase A of multi-persona testing (Phase B, the access diff, is next)*

## In one paragraph

A project now has **personas**: named logins of the site under test ("Admin", "Sales rep", "Read-only"). Admins
and owners add them on the project page; the login is stored encrypted and never shown again. On a suite page every
case gets a **Run as** picker. Running the suite signs each case in as its persona, each case in its own Chromium
session, different personas side by side. Cases with no persona use the one login the run asks for, as before.

## What changed

| Where | What |
|---|---|
| `supabase/migrations/20261208120000_project_personas.sql` | `project_personas` (sealed login, hint) and `suite_cases.persona_id`. **Not applied yet** |
| `src/server/personas.ts` | New. CRUD, allotment, `personaIneligibleReason`, `personaLoginsForReplay` (the one decrypt) |
| `src/server/index.ts` | 6 new routes (404 when off), `personas: true` on health, `PERSONAS_ENABLED` in the flag registry, `POST /api/replay` opens the suite's personas |
| `src/stages/replay.ts` | `runReplay({ personas })`, `runPersonaLanes`, `personaMaxParallel` |
| `src/stages/suiteRunner.ts` | `suiteCaseSlots()` exported; optional `persona` on case results and summaries |
| `public/app.js` | Personas card (project page), Run as picker (suite page), persona on progress rows and result cards |
| `tests/personas.test.ts` | New, 20 tests. `tests/multiTenancy.test.ts`: the 6 routes in the isolation tables, with the flag on |

## To turn it on

1. Apply the migration in Supabase.
2. Make a key file outside the repository (`openssl rand -hex 32 > /secure/testbench.key; chmod 600 …`) and set
   `LLM_KEY_FILE` to its path (already set if per-organisation API keys or Salesforce connections are in use — the
   same key is used).
3. `PERSONAS_ENABLED=true`. For real side-by-side lanes, `MAX_PARALLEL_CASES` ≥ the number of personas.

## Rollback

`PERSONAS_ENABLED=false`: no card, no picker, every persona route 404s, and `POST /api/replay` never reads an
allotment — a suite runs exactly as before. The table and column can stay; nothing reads them with the flag off.

## Checked

- `tsc` clean. Full suite: same failing files as before this change (the container's browser setup), +21 passing.
- A mutation check: making the replay ignore personas fails `tests/personas.test.ts`.
- Real browser (Chromium) against stubbed routes: add two personas (missing password caught; no password left in
  the page), allot them per case, a case that never signs in is refused and its picker put back, "▸ Run" on one case
  sends the suite, the result card says "Signed in as". No page errors.

## Deliberately not done

- **Phase B** (discover per persona, diff, propose allowed/denied checks) — next.
- Switching user inside one case (maker-checker), and personas for org-connection (OAuth) cases.
- Ordering between lanes that touch the same records (TD-205).
- A live run on a real Salesforce org with two profiles — the first thing to do once the migration is applied.
