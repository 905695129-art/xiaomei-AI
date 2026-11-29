-- Durable, atomic rate limiting for public Heart Studio Edge Functions.
-- Only hashed bucket identifiers are stored; raw IPs/tokens/secrets are never persisted.

create table if not exists public.heart_studio_rate_limits (
  bucket_hash text not null,
  window_start timestamptz not null,
  hit_count integer not null check (hit_count > 0),
  expires_at timestamptz not null,
  primary key (bucket_hash, window_start)
);

create index if not exists heart_studio_rate_limits_expiry_idx
  on public.heart_studio_rate_limits (expires_at);

alter table public.heart_studio_rate_limits enable row level security;
revoke all on public.heart_studio_rate_limits from anon, authenticated;
grant select, insert, update, delete on public.heart_studio_rate_limits to service_role;

create or replace function public.consume_heart_studio_rate_limit(
  p_bucket_hash text,
  p_limit integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_window_seconds integer;
  v_window_start timestamptz;
  v_hits integer;
  v_retry integer;
begin
  if p_bucket_hash is null or p_limit is null or p_window_seconds is null or length(p_bucket_hash) <> 64
     or p_bucket_hash !~ '^[0-9a-f]{64}$'
     or p_limit < 1 or p_limit > 10000
     or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_arguments' using errcode = '22023';
  end if;

  v_window_seconds := p_window_seconds;
  v_window_start := pg_catalog.to_timestamp(
    (pg_catalog.floor(extract(epoch from v_now) / v_window_seconds) * v_window_seconds)::double precision
  );

  insert into public.heart_studio_rate_limits as current_bucket
    (bucket_hash, window_start, hit_count, expires_at)
  values
    (p_bucket_hash, v_window_start, 1, v_window_start + pg_catalog.make_interval(secs => v_window_seconds * 2))
  on conflict (bucket_hash, window_start)
  do update set hit_count = current_bucket.hit_count + 1
  returning hit_count into v_hits;

  v_retry := greatest(1, ceil(extract(epoch from (v_window_start + pg_catalog.make_interval(secs => v_window_seconds) - v_now)))::integer);
  return pg_catalog.jsonb_build_object(
    'allowed', v_hits <= p_limit,
    'retry_after_seconds', v_retry,
    'remaining', greatest(0, p_limit - v_hits)
  );
end;
$$;

revoke all on function public.consume_heart_studio_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_heart_studio_rate_limit(text, integer, integer) to service_role;

comment on table public.heart_studio_rate_limits is
  'Atomic fixed-window rate-limit buckets. Keys are keyed HMAC-SHA-256 digests; raw client identifiers are not stored.';
