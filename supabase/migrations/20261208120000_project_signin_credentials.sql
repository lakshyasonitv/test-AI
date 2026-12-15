-- Saved test login per project (site-model phase 3, AC25-AC27, AC34).
-- WRITTEN, NOT APPLIED. Apply only after 20261201120000_project_signin.sql and 20261203120000_project_test_site.sql.
-- Adds the 'credentials-form' kind and ONE sealed column. The sealed value is AES-256-GCM output of
-- src/server/secretStore.ts (ct, iv, tag, custody). The key is held outside the database (LLM_KEY_FILE).
-- It holds, sealed together: the test username, password, and secret test inputs.
-- A 'salesforce-connection' row may also carry sealed secret inputs here; its sign-in stays OAuth.

alter table public.project_signin drop constraint if exists project_signin_kind;
alter table public.project_signin
  add constraint project_signin_kind check (kind in ('salesforce-connection', 'credentials-form'));

alter table public.project_signin add column if not exists sealed jsonb;

alter table public.project_signin drop constraint if exists project_signin_sealed_shape;
alter table public.project_signin
  add constraint project_signin_sealed_shape check (
    sealed is null or (sealed ? 'ct' and sealed ? 'iv' and sealed ? 'tag' and sealed ? 'custody')
  );

alter table public.project_signin drop constraint if exists project_signin_credentials_form;
alter table public.project_signin
  add constraint project_signin_credentials_form check (kind <> 'credentials-form' or sealed is not null);

comment on column public.project_signin.sealed is
  'Sealed test secrets (login, secret test inputs) as secretStore output. Never plaintext. Service role only.';
