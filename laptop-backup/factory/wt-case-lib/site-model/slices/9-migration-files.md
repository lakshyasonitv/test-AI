# Slice 9: the phase-3 migration (files only)

- Phase 3. First phase-3 slice. The Foreman shows the SQL to the user before slice 10 starts (settings: "only after the user sees the SQL").
- Repo: `wt-case-lib`, branch `discovery/case-library`. One commit, no Co-Authored-By or Claude lines.
- Read first: architecture section 7 (migration file, dry-run note). PRD AC34, AC35.

## Goal

Write one new migration that lets `project_signin` hold a `credentials-form` kind and one sealed column, plus a dry-run note that says exactly which files to apply and in what order. Nothing is applied.

## Visible outcome

Two new files: `supabase/migrations/20261208120000_project_signin_credentials.sql` and `supabase/APPLY-site-model.md`. The user can read the SQL and the apply order.

## ACs covered

AC34 (and the "nothing applied" half of AC35).

## Files you may touch

- NEW `supabase/migrations/20261208120000_project_signin_credentials.sql`: exactly the SQL in architecture section 7 (header comment included). If `20261208120000` is taken when you start, use the next free timestamp and update the note and test.
- NEW `supabase/APPLY-site-model.md`: the apply order (three files), the excluded `20261202120000_project_map.sql` and "do not use a plain `supabase db push`", the dry-run command (`begin; ... rollback;` piped to `psql`) and the apply command, both marked "for the user to run; the factory never runs them".
- NEW `tests/migrationSiteModel.test.ts`.

## Must NOT

- Edit any existing migration file (`20261201120000_project_signin.sql`, `20261202120000_project_map.sql`, `20261203120000_project_test_site.sql` stay byte-identical).
- Run `psql`, `supabase`, or any command that connects to a database.
- Add a table (no schedule table), a policy, or a second column.
- Touch any `.ts` file outside `tests/`.

## Tests to add (`tests/migrationSiteModel.test.ts`)

Reads files as text only.
1. The new file alters only `public.project_signin` (no `create table`, no `drop table`, no other table name).
2. The kind check lists exactly `'salesforce-connection'` and `'credentials-form'`.
3. Exactly one `add column`, named `sealed`, type `jsonb`.
4. `APPLY-site-model.md` names the three files in order, names `20261202120000_project_map.sql` as excluded, and contains "db push" in a "do not" sentence.
5. The three existing migration files are unchanged: compare their sha256 to `git show 344a396:<path>` output (run `git` through `execFileSync`, read-only).

## Done-check

```sh
npx vitest run tests/migrationSiteModel.test.ts
git diff --stat 344a396 -- supabase/migrations   # only the one new file
```
Then the full G1 list (architecture 8.3).
