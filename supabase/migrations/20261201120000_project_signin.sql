-- How a project's saved tests sign in when nobody is there (D-87, "Salesforce sign-in first").
--
-- One row per project, at most. Today the only kind is 'salesforce-connection': the project's saved
-- tests that sign in through `${env:SF_FRONTDOOR_URL}` use this org connection (an id of
-- salesforce_connections, or of a connection kept in the server's local connections file) when the
-- replay request names none, and a live AI trial on the project opens the org through it instead of
-- waiting for a hand sign-in. No row: everything behaves exactly as before.
--
-- NO SECRET IS STORED HERE. The connection id is opaque; the refresh token stays sealed in
-- salesforce_connections (key held outside this database, src/server/secretStore.ts). There is
-- deliberately no foreign key on salesforce_connection_id: a connection may live only in the
-- server's local connections file (SALESFORCE_CONNECTIONS_FILE), and the server checks that the id
-- belongs to the project's own organisation before it stores it (library.ts setProjectSignIn).
--
-- Additive: the server treats a missing table as "no binding" and logs it once.

create table if not exists public.project_signin (
  project_id uuid primary key references projects(id) on delete cascade,
  organisation_id uuid not null references organisations(id) on delete cascade,

  kind text not null,
  salesforce_connection_id text,

  updated_by uuid,
  updated_at timestamptz not null default now(),

  constraint project_signin_kind check (kind in ('salesforce-connection')),
  constraint project_signin_salesforce_connection check (
    kind <> 'salesforce-connection' or (salesforce_connection_id is not null and length(salesforce_connection_id) > 0)
  )
);

comment on table public.project_signin is
  'How a project''s saved tests sign in unattended (D-87). Holds an opaque Salesforce connection id, never a token. Service role only.';

-- Service role only, like salesforce_connections and org_llm_config: RLS on and no policy, so a
-- publishable key can neither read nor write it.
alter table public.project_signin enable row level security;
