-- Demo-day AI allowance (engineering plan decision 4). Apply only with the owner's explicit go-ahead, before the event.
-- Raises only the shared caps: 20 → 30 calls a minute and 100 → 1,000 a UTC day across all guests. Each guest keeps
-- 6 a minute and 30 a day, so one visitor can't use up the event's allowance. Groq's own Free-plan request and token
-- limits may still be reached first; those answers fall back to the rule parser and manual entry as before.
-- shortcut: limits stay hard-coded in the function, as in 20261129152814_voice_ai_usage.sql. After the event, restore
-- 20/100 with a new migration that re-creates the function from that file.
-- The function body is otherwise unchanged: same lock, counters, cleanup, errors and grants.
begin;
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
      ('global-day',day_stamp,1000),('global-minute',minute_stamp,30),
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
commit;
