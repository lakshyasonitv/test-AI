-- "Test site: orders and payments here are not real" (purchase guard, D-91 / TD-216).
-- WRITTEN, NOT APPLIED. The server works without it: the switch is then held in memory until a restart.
-- A missing row means the switch is OFF. Writes go through the server's service-role key only.
create table if not exists public.project_test_site (
  project_id uuid primary key references public.projects(id) on delete cascade,
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  enabled boolean not null default false,
  -- The exact host (lowercase, no port, no www) the admin saved. The guard matches against it, never against a run's start address.
  host text not null default '',
  enabled_by uuid,
  enabled_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists project_test_site_org_idx on public.project_test_site (organisation_id);
alter table public.project_test_site enable row level security;
create policy project_test_site_read on public.project_test_site for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id));
create policy project_test_site_no_client_writes on public.project_test_site as restrictive for all to authenticated
  using (false) with check (false);
