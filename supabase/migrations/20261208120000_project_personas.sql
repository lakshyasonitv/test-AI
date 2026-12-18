-- Personas (D-89): named logins of the application under test, kept per PROJECT, so a saved suite can
-- run each of its cases as a different user ("Admin", "Sales rep", "Read-only") — each case in its
-- own browser, signed in as the persona it is allotted to.
--
-- THIS TABLE HOLDS REAL CREDENTIALS, a recorded exception to CLAUDE.md rule 5 that the user chose
-- (DECISIONS.md D-89). They are stored ONLY as AES-256-GCM ciphertext, sealed the same way
-- org_llm_config seals an API key and salesforce_connections seals a refresh token: the key is held
-- outside this database (src/server/secretStore.ts, LLM_KEY_FILE), so a dump of this table alone
-- opens nothing. The username and the password are sealed TOGETHER, as one JSON value. The only
-- plaintext about the login is `username_hint` (a few characters and the domain, written by the
-- server), so a person can tell two personas apart without the login being readable.
--
-- Additive: nothing reads this table or the new column until PERSONAS_ENABLED=true on the server.

create table if not exists public.project_personas (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  description text,

  -- Sealed {"username": ..., "password": ...}. All four are required together; none is secret alone.
  login_ct text not null,
  login_iv text not null,
  login_tag text not null,
  login_custody text not null,
  username_hint text,

  created_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  updated_by uuid,

  unique (project_id, name)
);
create index if not exists project_personas_project_idx on public.project_personas (project_id);

comment on table public.project_personas is
  'Named logins for the app under test (D-89). Credentials are AES-256-GCM ciphertext with the key held outside this database. Never returned to any client.';

-- Which persona a case runs as WITHIN ONE SUITE. On the join row, not on test_cases: the same case can
-- be "as Admin" in one suite and "as Read-only" in another, which is the point of an access suite.
-- Deleting a persona clears its assignments rather than deleting suite membership.
alter table public.suite_cases
  add column if not exists persona_id uuid references public.project_personas(id) on delete set null;

-- Service role only: RLS on and no policy, so a publishable key reads nothing.
alter table public.project_personas enable row level security;
