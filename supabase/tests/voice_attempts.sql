-- Fictional transcripts only, rolled back in the isolated test database.
begin;
select * from public.profile_update('user_VoiceTraceA','Asha','trace_asha');
select * from public.profile_update('user_VoiceTraceB','Kabir','trace_kabir');
set local role service_role;
do $$
declare e jsonb; result jsonb; denied boolean;
begin
  if has_table_privilege('anon','private.voice_attempt_events','SELECT,INSERT') or
     has_table_privilege('authenticated','private.voice_attempt_events','SELECT,INSERT') or
     has_function_privilege('anon','public.personal_voice_events(text,jsonb)','EXECUTE') or
     has_function_privilege('authenticated','public.personal_voice_events(text,jsonb)','EXECUTE') then
    raise exception 'Diagnostics are accessible without server authorization';
  end if;
  e:=jsonb_build_array(jsonb_build_object('attemptId',gen_random_uuid(),'eventId',gen_random_uuid(),'sequence',1,'source','client','stage','transcript_received','transcript','Maine tea ke 100 diye','details',jsonb_build_object('groupId','fictional')));
  perform public.personal_voice_events('user_VoiceTraceA',e);
  perform public.personal_voice_events('user_VoiceTraceA',e);
  result:=public.personal_voice_events('user_VoiceTraceA');
  if jsonb_array_length(result)<>1 or result->0->>'transcript'<>'Maine tea ke 100 diye' or result->0 ? 'actor' then raise exception 'Transcription lost or retry duplicated';end if;
  if jsonb_array_length(public.personal_voice_events('user_VoiceTraceB'))<>0 then raise exception 'Another user saw private words';end if;
  denied:=false;
  begin perform public.personal_voice_events('user_NotOnboarded',e);exception when insufficient_privilege then denied:=true;end;
  if not denied then raise exception 'Unknown account was accepted';end if;
  denied:=false;
  begin perform public.personal_voice_events('user_VoiceTraceA',jsonb_set(e,'{0,transcript}',to_jsonb(repeat('x',801))));exception when check_violation then denied:=true;end;
  if not denied then raise exception 'Transcript limit bypassed';end if;
  insert into private.voice_attempt_events(actor,attempt_id,event_id,sequence,source,stage)
    select 'user_VoiceTraceA',gen_random_uuid(),gen_random_uuid(),1,'client','attempt_started' from generate_series(1,2499);
  perform public.personal_voice_events('user_VoiceTraceA',e);
  denied:=false;
  begin perform public.personal_voice_events('user_VoiceTraceA',jsonb_set(e,'{0,eventId}',to_jsonb(gen_random_uuid())));exception when program_limit_exceeded then denied:=true;end;
  if not denied or (select count(*) from private.voice_attempt_events where actor='user_VoiceTraceA')<>2500 then raise exception 'Daily cap or retry rollback failed';end if;

end $$;
reset role;
-- Old rows are excluded from reads and removed on the next write.
update private.voice_attempt_events set created_at=now()-interval '8 days' where actor='user_VoiceTraceA';
set local role service_role;
do $$
begin
 if jsonb_array_length(public.personal_voice_events('user_VoiceTraceA'))<>0 then raise exception 'Expired words returned';end if;
 perform public.personal_voice_events('user_VoiceTraceB',jsonb_build_array(jsonb_build_object('attemptId',gen_random_uuid(),'eventId',gen_random_uuid(),'sequence',1,'source','client','stage','attempt_started')));
 if exists(select 1 from private.voice_attempt_events where actor='user_VoiceTraceA') then raise exception 'Expired words retained after write';end if;
end $$;
rollback;
