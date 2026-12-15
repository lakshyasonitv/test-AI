-- Per-project site map (design "Multi-purpose live agent", section 5; D-89).
--
-- What the app looks like, kept per project so the live agent and the cases can start from it
-- instead of from nothing. The map is HINTS, never evidence (D-54): grounding still needs the live
-- page. Nothing here is read as a verdict.
--
-- Four tables, all scoped by organisation AND project (as kb/projectDiscovery.ts keys its cache):
--   project_map_entries   objects, record types, pages, screens, forms, fields, actions
--   project_map_facts     things the agent noted; a verdict-affecting one is ignored until a person approves it
--   project_map_meta      the org setup fingerprint and the org snapshot it was read from
--   project_agent_settings the per-project gate: a MISSING row means every feature is on
--
-- `data` holds NAMES only, never css, test ids or element ids (generated per session on Lightning).
--
-- Access is the library's: RLS on, a read policy scoped to the projects the caller may see, client
-- writes denied by a RESTRICTIVE policy, every write through the server's service-role key.
-- The migration only creates; it deletes nothing and rewrites no existing table.

create table if not exists public.project_map_entries (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null
    check (kind in ('object', 'record_type', 'page', 'screen', 'form', 'field', 'action')),
  -- URL pattern, API name or screen fingerprint.
  key text not null,
  parent_id uuid references public.project_map_entries(id) on delete set null,
  data jsonb not null default '{}'::jsonb,
  source text not null
    check (source in ('crawl', 'org_api', 'agent', 'person')),
  source_run_id text,
  confidence numeric not null default 1 check (confidence >= 0 and confidence <= 1),
  status text not null default 'active'
    check (status in ('active', 'stale', 'deleted')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  updated_by uuid,
  unique (project_id, kind, key)
);
create index if not exists project_map_entries_project_idx on public.project_map_entries (organisation_id, project_id);
create index if not exists project_map_entries_parent_idx on public.project_map_entries (parent_id);

create table if not exists public.project_map_facts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  -- e.g. flow_sets_field, field_default, ui_hint. affects_verdict is set by the server from this, never by the caller.
  kind text not null,
  subject jsonb not null default '{}'::jsonb,
  statement text not null,
  affects_verdict boolean not null default false,
  source text not null
    check (source in ('crawl', 'org_api', 'agent', 'person')),
  confidence numeric not null default 0.5 check (confidence >= 0 and confidence <= 1),
  status text not null default 'proposed'
    check (status in ('proposed', 'approved', 'rejected')),
  approved_by uuid,
  approved_at timestamptz,
  source_run_id text,
  -- The org setup fingerprint this fact was approved under; a different fingerprint sends it back to 'proposed'.
  org_fingerprint text,
  created_at timestamptz not null default now()
);
create index if not exists project_map_facts_project_idx on public.project_map_facts (organisation_id, project_id, status);

create table if not exists public.project_map_meta (
  project_id uuid primary key references public.projects(id) on delete cascade,
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  org_fingerprint text,
  -- A SalesforceOrgModel (src/schema/appModel.ts); names and setup only.
  org_snapshot jsonb,
  refreshed_at timestamptz not null default now()
);
create index if not exists project_map_meta_org_idx on public.project_map_meta (organisation_id);

-- A missing row means every feature is ON. cleanup_enabled: agent runs clean up their own records.
create table if not exists public.project_agent_settings (
  project_id uuid primary key references public.projects(id) on delete cascade,
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  agent_enabled boolean not null default true,
  heal_enabled boolean not null default true,
  map_enabled boolean not null default true,
  cleanup_enabled boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists project_agent_settings_org_idx on public.project_agent_settings (organisation_id);

comment on table public.project_map_entries is
  'Per-project site map: names only, never css or ids. Hints, never evidence.';
comment on table public.project_map_facts is
  'Facts the agent noted about a project. A verdict-affecting fact is ignored until a person approves it.';
comment on table public.project_agent_settings is
  'Per-project agent gates. A missing row means every feature is on.';

-- RLS, as the library tables (20260910120000 / 20260910120100): enabled, SELECT for `authenticated`
-- scoped to the projects the caller may see, no policy for `anon`, client writes denied by RESTRICTIVE
-- policies (AND-ed with anything permissive added later). The server's service-role key bypasses RLS.
do $$
declare
  t text;
  tables text[] := array[
    'project_map_entries',
    'project_map_facts',
    'project_map_meta',
    'project_agent_settings'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', 'members read map in projects they were added to', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (project_id in (select private.user_visible_project_ids()))',
      'members read map in projects they were added to', t);

    execute format('drop policy if exists %I on public.%I', 'clients may not insert', t);
    execute format('drop policy if exists %I on public.%I', 'clients may not update', t);
    execute format('drop policy if exists %I on public.%I', 'clients may not delete', t);
    execute format(
      'create policy %I on public.%I as restrictive for insert to anon, authenticated with check (false)',
      'clients may not insert', t);
    execute format(
      'create policy %I on public.%I as restrictive for update to anon, authenticated using (false) with check (false)',
      'clients may not update', t);
    execute format(
      'create policy %I on public.%I as restrictive for delete to anon, authenticated using (false)',
      'clients may not delete', t);
  end loop;
end $$;
