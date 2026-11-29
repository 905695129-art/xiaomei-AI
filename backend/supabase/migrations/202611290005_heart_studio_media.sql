-- Private media metadata for the Supabase validation backend.
-- The production China-mainland deployment will use the same logical model
-- on its selected mainland PostgreSQL service; this migration creates no cloud resources.

create table if not exists public.heart_studio_media (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.heart_studio_projects(id) on delete cascade,
  object_key text not null unique,
  kind text not null check (kind in ('image', 'audio', 'video')),
  mime text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'ready', 'deleted')),
  upload_expires_at timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  deleted_at timestamptz,
  constraint heart_studio_media_kind_mime_check check (
    (kind = 'image' and mime in ('image/jpeg', 'image/png', 'image/webp') and size_bytes <= 12582912)
    or (kind = 'audio' and mime in ('audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav') and size_bytes <= 20971520)
    or (kind = 'video' and mime in ('video/mp4', 'video/webm', 'video/quicktime') and size_bytes <= 83886080)
  )
);

create index if not exists heart_studio_media_share_status_idx
  on public.heart_studio_media (share_id, status);
create index if not exists heart_studio_media_pending_expiry_idx
  on public.heart_studio_media (upload_expires_at)
  where status = 'pending';

alter table public.heart_studio_media enable row level security;
revoke all on public.heart_studio_media from anon, authenticated;
grant select, insert, update, delete on public.heart_studio_media to service_role;

-- The project row lock serializes concurrent reservations for one share, so
-- simultaneous ticket requests cannot race past the count/byte quota.
create or replace function public.reserve_heart_studio_media(
  p_share_id uuid,
  p_kind text,
  p_mime text,
  p_size_bytes bigint,
  p_sha256 text
)
returns table(media_id uuid, object_key text, upload_expires_at timestamptz)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_share public.heart_studio_projects%rowtype;
  v_count bigint;
  v_total_bytes bigint;
  v_media_id uuid;
  v_object_key text;
begin
  if p_kind is null or p_mime is null or p_size_bytes is null or p_sha256 is null
    or p_kind not in ('image', 'audio', 'video')
    or p_size_bytes <= 0
    or p_sha256 !~ '^[0-9a-fA-F]{64}$'
    or not (
      (p_kind = 'image' and p_mime in ('image/jpeg', 'image/png', 'image/webp') and p_size_bytes <= 12582912)
      or (p_kind = 'audio' and p_mime in ('audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav') and p_size_bytes <= 20971520)
      or (p_kind = 'video' and p_mime in ('video/mp4', 'video/webm', 'video/quicktime') and p_size_bytes <= 83886080)
    ) then
    return;
  end if;

  select * into v_share
  from public.heart_studio_projects
  where id = p_share_id
  for update;

  if not found or v_share.revoked_at is not null
    or (v_share.expires_at is not null and v_share.expires_at <= now()) then
    return;
  end if;

  select count(*), coalesce(sum(size_bytes), 0)
    into v_count, v_total_bytes
  from public.heart_studio_media
  where share_id = p_share_id and status <> 'deleted';

  if v_count >= 100 or v_total_bytes + p_size_bytes > 209715200 then
    return;
  end if;

  v_media_id := gen_random_uuid();
  v_object_key := 'shares/' || p_share_id::text || '/' || v_media_id::text;

  insert into public.heart_studio_media (
    id, share_id, object_key, kind, mime, size_bytes, sha256, status, upload_expires_at
  ) values (
    v_media_id, p_share_id, v_object_key, p_kind, p_mime,
    p_size_bytes, lower(p_sha256), 'pending', now() + interval '30 minutes'
  );

  return query
    select v_media_id, v_object_key, now() + interval '30 minutes';
end;
$$;

create or replace function public.mark_heart_studio_media_ready(
  p_share_id uuid,
  p_media_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated boolean := false;
begin
  update public.heart_studio_media m
  set status = 'ready', ready_at = now()
  where m.id = p_media_id
    and m.share_id = p_share_id
    and m.status = 'pending'
    and m.upload_expires_at > now()
    and exists (
      select 1 from public.heart_studio_projects p
      where p.id = p_share_id
        and p.revoked_at is null
        and (p.expires_at is null or p.expires_at > now())
    );
  v_updated := found;
  return v_updated;
end;
$$;

create or replace function public.release_heart_studio_pending_media(
  p_share_id uuid,
  p_media_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_deleted boolean := false;
begin
  delete from public.heart_studio_media
  where id = p_media_id and share_id = p_share_id and status = 'pending';
  v_deleted := found;
  return v_deleted;
end;
$$;

revoke all on function public.reserve_heart_studio_media(uuid, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.mark_heart_studio_media_ready(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_heart_studio_pending_media(uuid, uuid) from public, anon, authenticated;

-- Tombstone first so failed object deletion cannot leave media accessible.
create or replace function public.mark_heart_studio_media_deleted(
  p_share_id uuid,
  p_media_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_updated boolean := false;
begin
  update public.heart_studio_media
  set status = 'deleted', deleted_at = coalesce(deleted_at, now())
  where id = p_media_id and share_id = p_share_id;
  v_updated := found;
  -- Return true for an existing tombstone as well, so object deletion can retry.
  return v_updated or exists (
    select 1 from public.heart_studio_media
    where id = p_media_id and share_id = p_share_id and status = 'deleted'
  );
end;
$function$;

revoke all on function public.mark_heart_studio_media_deleted(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_heart_studio_media(uuid, text, text, bigint, text) to service_role;
grant execute on function public.mark_heart_studio_media_ready(uuid, uuid) to service_role;
grant execute on function public.release_heart_studio_pending_media(uuid, uuid) to service_role;
grant execute on function public.mark_heart_studio_media_deleted(uuid, uuid) to service_role;

comment on table public.heart_studio_media is
  'Private object metadata only; objects remain in a private bucket and are accessed via short-lived signed tickets.';
