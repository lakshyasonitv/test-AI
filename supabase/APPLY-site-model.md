# Apply the site-model migrations (written, not applied)

For the user to run. The factory never runs any command on this page.

## Order (these three files, and only these)

1. `supabase/migrations/20261201120000_project_signin.sql`
2. `supabase/migrations/20261203120000_project_test_site.sql`
3. `supabase/migrations/20261208120000_project_signin_credentials.sql`

## Excluded

`supabase/migrations/20261202120000_project_map.sql` is excluded: do not apply it for this work.
Do not use a plain `supabase db push`, because it would apply that file too.

## Dry run (for the user to run; the factory never runs it)

The transaction is rolled back. It still connects to the database.

```sh
( echo 'begin;'; cat supabase/migrations/20261201120000_project_signin.sql supabase/migrations/20261203120000_project_test_site.sql supabase/migrations/20261208120000_project_signin_credentials.sql; echo 'rollback;' ) | psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1
```

## Apply (for the user to run; the factory never runs it)

The same pipe with `commit;` instead of `rollback;`:

```sh
( echo 'begin;'; cat supabase/migrations/20261201120000_project_signin.sql supabase/migrations/20261203120000_project_test_site.sql supabase/migrations/20261208120000_project_signin_credentials.sql; echo 'commit;' ) | psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1
```

Until it is applied, the server treats the missing column as "no saved test login" and works as before.
