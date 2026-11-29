-- PostgreSQL integration smoke test for Heart Studio migrations 001-006.
\set ON_ERROR_STOP on

insert into public.heart_studio_projects
  (id, share_token_hash, creator_secret_hash, project_data)
values
  ('10000000-0000-4000-8000-000000000001', repeat('a', 64), repeat('b', 64), '{}'::jsonb);

do $test$
declare
  v_media record;
  v_ready boolean;
  v_revoked boolean;
  v_claim record;
  v_completed boolean;
  v_status text;
begin
  select * into v_media
  from public.reserve_heart_studio_media(
    '10000000-0000-4000-8000-000000000001',
    'image', 'image/png', 128, repeat('c', 64)
  );
  if v_media.media_id is null then
    raise exception 'reserve_media_failed';
  end if;

  v_ready := public.mark_heart_studio_media_ready(
    '10000000-0000-4000-8000-000000000001', v_media.media_id
  );
  if not v_ready then raise exception 'mark_ready_failed'; end if;

  v_revoked := public.revoke_heart_studio_share_and_media(
    '10000000-0000-4000-8000-000000000001'
  );
  if not v_revoked then raise exception 'revoke_share_failed'; end if;

  select status into v_status from public.heart_studio_media where id = v_media.media_id;
  if v_status <> 'deleted' then raise exception 'media_not_tombstoned'; end if;

  select * into v_claim from public.claim_heart_studio_media_cleanup(10)
  where media_id = v_media.media_id;
  if v_claim.media_id is null then raise exception 'cleanup_claim_failed'; end if;

  v_completed := public.complete_heart_studio_media_cleanup(
    v_media.media_id, '10000000-0000-4000-8000-000000000001'
  );
  if not v_completed then raise exception 'cleanup_completion_failed'; end if;

  if not exists (
    select 1 from public.heart_studio_media
    where id = v_media.media_id and object_deleted_at is not null
  ) then raise exception 'cleanup_not_recorded'; end if;

  -- Repeated revocation remains idempotent.
  if not public.revoke_heart_studio_share_and_media(
    '10000000-0000-4000-8000-000000000001'
  ) then raise exception 'repeated_revoke_not_idempotent'; end if;
end;
$test$;
