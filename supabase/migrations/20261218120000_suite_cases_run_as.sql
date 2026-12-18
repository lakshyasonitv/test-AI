-- Suite "Run as" (SAVED_PERSONAS_ENABLED, D-103).
-- WRITTEN, NOT APPLIED. Additive: one nullable column, no backfill, no policy change.
-- Holds a persona NAME (never a credential): the persona whose saved, sealed login
-- (project_signin.sealed -> personas) a suite case signs in as on replay. Null = the default login.
-- A name with no saved login blocks that case on replay with a reason; nothing is guessed.

alter table public.suite_cases add column if not exists run_as text;

alter table public.suite_cases drop constraint if exists suite_cases_run_as_shape;
alter table public.suite_cases
  add constraint suite_cases_run_as_shape check (run_as is null or run_as ~ '^[A-Za-z][A-Za-z0-9 _-]{0,29}$');

comment on column public.suite_cases.run_as is
  'Persona name whose saved login this suite case replays as (SAVED_PERSONAS_ENABLED). Not a secret.';
