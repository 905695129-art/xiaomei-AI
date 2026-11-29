create extension if not exists pgcrypto;

create table if not exists public.heart_studio_projects (
  id uuid primary key default gen_random_uuid(),
  share_token_hash text not null unique,
  creator_secret_hash text not null,
  project_data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  view_count bigint not null default 0 check (view_count >= 0)
);

create index if not exists heart_studio_projects_active_idx
  on public.heart_studio_projects (share_token_hash)
  where revoked_at is null;

create table if not exists public.heart_studio_responses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.heart_studio_projects(id) on delete cascade,
  response_data jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists heart_studio_responses_project_created_idx
  on public.heart_studio_responses (project_id, created_at desc);

alter table public.heart_studio_projects enable row level security;
alter table public.heart_studio_responses enable row level security;

-- No direct anonymous table access. Edge Functions use the service-role key
-- only after validating the share token or creator secret.
revoke all on public.heart_studio_projects from anon, authenticated;
revoke all on public.heart_studio_responses from anon, authenticated;

-- Supabase now requires explicit Data API grants for newly created public tables.
-- Only the Edge Functions' service_role may access these tables through PostgREST.
grant select, insert, update, delete on public.heart_studio_projects to service_role;
grant select, insert, update, delete on public.heart_studio_responses to service_role;

comment on table public.heart_studio_projects is
  'Anonymous Heart Studio share records. Token and creator secret are stored only as SHA-256 hashes.';
comment on column public.heart_studio_projects.project_data is
  'Sanitized project JSON. Large media must be moved to private object storage before production launch.';
