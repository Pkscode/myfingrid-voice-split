-- Owner-requested Personal diagnostics. Raw audio and credentials are never stored.
create table private.voice_attempt_events (
  actor text not null,
  attempt_id uuid not null,
  event_id uuid not null,
  sequence integer not null check(sequence between 0 and 1000),
  source text not null check(source in ('client','server')),
  stage text not null check(stage ~ '^[a-z_]{1,40}$'),
  transcript text check(length(transcript)<=800),
  details jsonb not null default '{}'::jsonb check(pg_column_size(details)<=16000),
  created_at timestamptz not null default clock_timestamp(),
  primary key(actor,attempt_id,event_id)
);
create index voice_attempt_actor_time on private.voice_attempt_events(actor,created_at desc);
create index voice_attempt_retention_time on private.voice_attempt_events(created_at);
alter table private.voice_attempt_events enable row level security;
revoke all on private.voice_attempt_events from public,anon,authenticated;
grant select,insert,delete on private.voice_attempt_events to service_role;

create function public.personal_voice_events(clerk_user text, events jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item jsonb;
begin
  if not exists(select 1 from public.profiles where clerk_user_id=clerk_user) then raise insufficient_privilege;end if;
  -- Keep a seven-day diagnostic window. Expired rows are purged whenever diagnostics are written.
  if events is null then
    return coalesce((select jsonb_agg(to_jsonb(x)-'actor') from (
      select * from private.voice_attempt_events where actor=clerk_user
        and created_at>now()-interval '7 days' order by created_at desc limit 150
    )x),'[]'::jsonb);
  end if;
  if jsonb_typeof(events)<>'array' or jsonb_array_length(events) not between 1 and 12 then raise invalid_parameter_value;end if;
  perform pg_advisory_xact_lock(hashtextextended('personal-voice-diagnostics:'||clerk_user,0));
  delete from private.voice_attempt_events where created_at<now()-interval '7 days';
  for item in select value from jsonb_array_elements(events) loop
    insert into private.voice_attempt_events(actor,attempt_id,event_id,sequence,source,stage,transcript,details)
      values(clerk_user,(item->>'attemptId')::uuid,(item->>'eventId')::uuid,(item->>'sequence')::integer,
        item->>'source',item->>'stage',item->>'transcript',coalesce(item->'details','{}'::jsonb))
      on conflict do nothing;
  end loop;
  -- Check after deduplication. A lost acknowledgement can retry an existing event even at the cap.
  if (select count(*) from private.voice_attempt_events where actor=clerk_user and created_at>now()-interval '1 day')>2500 then raise program_limit_exceeded;end if;
  return jsonb_build_object('stored',true);
end $$;
revoke all on function public.personal_voice_events(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_voice_events(text,jsonb) to service_role;
