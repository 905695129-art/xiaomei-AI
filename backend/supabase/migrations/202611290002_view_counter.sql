create or replace function public.increment_heart_studio_view_count(project_uuid uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.heart_studio_projects
  set view_count = view_count + 1
  where id = project_uuid and revoked_at is null;
$$;

revoke all on function public.increment_heart_studio_view_count(uuid) from public, anon, authenticated;
