# Apply the site-model migrations (written, not applied)

For the user to run. Nothing in the repo runs any command on this page.

## Order (these three files)

1. `supabase/migrations/20261201120000_project_signin.sql` (a project's Salesforce org-connection binding)
2. `supabase/migrations/20261202120000_project_map.sql` (project map and agent settings)
3. `supabase/migrations/20261203120000_project_test_site.sql` (the per-project Test site switch)

Do not use a plain `supabase db push` unless you intend to apply every pending migration.

## Dry run

The transaction is rolled back. It still connects to the database.

```sh
( echo 'begin;'; cat supabase/migrations/20261201120000_project_signin.sql supabase/migrations/20261202120000_project_map.sql supabase/migrations/20261203120000_project_test_site.sql; echo 'rollback;' ) | psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1
```

## Apply

The same pipe with `commit;` instead of `rollback;`.

Until applied, the server treats a missing table as "nothing saved" and works as before.
