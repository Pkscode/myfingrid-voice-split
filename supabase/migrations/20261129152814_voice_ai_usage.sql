-- Only quota counters are stored: never transcripts, member lists, audio or model output.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create table private.voice_ai_usage (
  scope text not null,
  window_start timestamptz not null,
  calls integer not null check (calls >= 0),
  primary key (scope, window_start)
);
alter table private.voice_ai_usage enable row level security;
revoke all on private.voice_ai_usage from public, anon, authenticated;
create or replace function private.reserve_voice_ai_usage()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  who uuid := auth.uid();
  stamp timestamptz := pg_catalog.now();
  minute_stamp timestamptz := pg_catalog.date_trunc('minute', stamp);
  day_stamp timestamptz := pg_catalog.date_trunc('day', stamp at time zone 'UTC') at time zone 'UTC';
  scope_name text;
  window_value timestamptz;
  limit_value integer;
  updated integer;
begin
  if who is null then raise exception 'Guest authentication required' using errcode = '42501'; end if;
  -- One lock serializes the global/user reservations; any failure rolls back all counters.
  perform pg_catalog.pg_advisory_xact_lock(753921604);
  delete from private.voice_ai_usage where window_start < stamp - interval '7 days';
  for scope_name, window_value, limit_value in
    select * from (values
      ('global-day',day_stamp,100),('global-minute',minute_stamp,20),
      ('guest-day:'||who::text,day_stamp,30),('guest-minute:'||who::text,minute_stamp,6)
    ) as quotas(scope, starts, maximum)
  loop
    insert into private.voice_ai_usage(scope,window_start,calls) values(scope_name,window_value,1)
    on conflict (scope,window_start) do update set calls=voice_ai_usage.calls+1
      where voice_ai_usage.calls < limit_value returning calls into updated;
    if not found then raise exception 'AI usage allowance reached' using errcode = 'P0001'; end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.reserve_voice_ai_usage() from public, anon;
grant execute on function private.reserve_voice_ai_usage() to authenticated;
-- Public wrapper has no table privileges and delegates only the authenticated reservation.
create or replace function public.reserve_voice_ai_usage()
returns boolean language sql security invoker set search_path = '' as $$
  select private.reserve_voice_ai_usage();
$$;
revoke all on function public.reserve_voice_ai_usage() from public, anon;
grant execute on function public.reserve_voice_ai_usage() to authenticated;
