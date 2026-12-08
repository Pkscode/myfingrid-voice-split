-- Admin SQL check while AI is disabled/quota is available. Every test counter rolls back.
begin;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000977',true);
do $$
declare n integer; before_calls integer; after_calls integer; blocked boolean := false;
begin
  if has_function_privilege('anon','public.reserve_voice_ai_usage()','execute') then raise exception 'Public reservation access'; end if;
  if has_table_privilege('authenticated','private.voice_ai_usage','select') or has_table_privilege('authenticated','private.voice_ai_usage','insert') then raise exception 'Direct counter access'; end if;
  for n in 1..6 loop perform public.reserve_voice_ai_usage(); end loop;
  select sum(calls) into before_calls from private.voice_ai_usage;
  begin perform public.reserve_voice_ai_usage(); exception when sqlstate 'P0001' then blocked := true; end;
  select sum(calls) into after_calls from private.voice_ai_usage;
  if not blocked or before_calls <> after_calls then raise exception 'Rate limit/atomicity failed'; end if;
  -- 1000 is at or past the daily cap both before (100) and after (1,000) the demo-day migration.
  update private.voice_ai_usage set calls=1000 where scope='global-day' and window_start=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000978',true);
  blocked := false;
  begin perform public.reserve_voice_ai_usage(); exception when sqlstate 'P0001' then blocked := true; end;
  if not blocked then raise exception 'Global daily limit failed'; end if;
end $$;
rollback;
