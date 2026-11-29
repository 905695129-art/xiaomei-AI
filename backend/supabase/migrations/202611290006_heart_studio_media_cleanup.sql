-- Durable private-media cleanup queue.
-- Safe to apply after 202611290005_heart_studio_media.sql.

alter table public.heart_studio_media
  add column if not exists cleanup_attempts integer not null default 0 check (cleanup_attempts >= 0),
  add column if not exists cleanup_after timestamptz not null default now(),
  add column if not exists object_deleted_at timestamptz,
  add column if not exists cleanup_last_error text;

create index if not exists heart_studio_media_cleanup_due_idx
  on public.heart_studio_media (cleanup_after, created_at)
  where status = 'deleted' and object_deleted_at is null;

create or replace function public.claim_heart_studio_media_cleanup(p_limit integer default 50)
returns table(media_id uuid, share_id uuid, object_key text, attempts integer)
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
begin
  if p_limit < 1 or p_limit > 200 then
    raise exception 'invalid_cleanup_batch_size';
  end if;

  -- Expired, unfinished uploads become unreadable and enter the same queue.
  update public.heart_studio_media
  set status = 'deleted',
      deleted_at = coalesce(deleted_at, now()),
      cleanup_after = least(cleanup_after, now())
  where status = 'pending' and upload_expires_at <= now();

  return query
  with due as (
    select m.id
    from public.heart_studio_media m
    where m.status = 'deleted'
      and m.object_deleted_at is null
      and m.cleanup_after <= now()
    order by m.cleanup_after, m.created_at
    for update skip locked
    limit p_limit
  ), claimed as (
    update public.heart_studio_media m
    set cleanup_attempts = m.cleanup_attempts + 1,
        cleanup_after = now() + interval '5 minutes'
    from due
    where m.id = due.id
    returning m.id, m.share_id, m.object_key, m.cleanup_attempts
  )
  select claimed.id, claimed.share_id, claimed.object_key, claimed.cleanup_attempts
  from claimed;
end;
$function$;

create or replace function public.complete_heart_studio_media_cleanup(
  p_media_id uuid,
  p_share_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare v_updated boolean := false;
begin
  update public.heart_studio_media
  set object_deleted_at = coalesce(object_deleted_at, now()),
      cleanup_last_error = null
  where id = p_media_id and share_id = p_share_id and status = 'deleted';
  v_updated := found;
  return v_updated;
end;
$function$;

create or replace function public.fail_heart_studio_media_cleanup(
  p_media_id uuid,
  p_share_id uuid,
  p_error_code text default 'object_delete_failed'
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare v_updated boolean := false;
begin
  update public.heart_studio_media
  set cleanup_after = now() + make_interval(secs =>
        least(3600, 30 * power(2, least(cleanup_attempts, 7))::integer)),
      cleanup_last_error = left(coalesce(p_error_code, 'object_delete_failed'), 120)
  where id = p_media_id and share_id = p_share_id
    and status = 'deleted' and object_deleted_at is null;
  v_updated := found;
  return v_updated;
end;
$function$;

revoke all on function public.claim_heart_studio_media_cleanup(integer) from public, anon, authenticated;
revoke all on function public.complete_heart_studio_media_cleanup(uuid, uuid) from public, anon, authenticated;
revoke all on function public.fail_heart_studio_media_cleanup(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_heart_studio_media_cleanup(integer) to service_role;
grant execute on function public.complete_heart_studio_media_cleanup(uuid, uuid) to service_role;
grant execute on function public.fail_heart_studio_media_cleanup(uuid, uuid, text) to service_role;


-- Revoke a share and enqueue every associated media object atomically.
create or replace function public.revoke_heart_studio_share_and_media(p_share_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_found boolean := false;
begin
  update public.heart_studio_projects
  set revoked_at = coalesce(revoked_at, now())
  where id = p_share_id;
  v_found := found;
  if not v_found then return false; end if;

  update public.heart_studio_media
  set status = 'deleted',
      deleted_at = coalesce(deleted_at, now()),
      cleanup_after = least(cleanup_after, now())
  where share_id = p_share_id
    and status <> 'deleted';

  return true;
end;
$function$;

revoke all on function public.revoke_heart_studio_share_and_media(uuid) from public, anon, authenticated;
grant execute on function public.revoke_heart_studio_share_and_media(uuid) to service_role;
