-- Fictional accounts only. Every mutation rolls back.
begin;
select * from public.profile_update('user_VisibilityA','Asha','visibility_a');
select * from public.profile_update('user_VisibilityB','Kabir','visibility_b');
set local role service_role;
do $test$
declare a uuid; b uuid; gid uuid; empty_id uuid; v bigint; cmd jsonb; result jsonb; inv record; mid uuid; refused boolean;
begin
  if has_function_privilege('anon','public.personal_group_manage(text,jsonb)','execute') or has_function_privilege('authenticated','public.personal_group_manage(text,jsonb)','execute') then raise exception 'Public management access';end if;
  select id into a from public.profiles where handle='visibility_a';select id into b from public.profiles where handle='visibility_b';
  result:=public.personal_groups_request('user_VisibilityA',jsonb_build_object('action','create','name','Visibility fixture','invitees',jsonb_build_array(jsonb_build_object('id',b,'handle','visibility_b')),'requestId',gen_random_uuid()));
  gid:=(result->>'groupId')::uuid;
  select * into inv from public.personal_group_invites where group_id=gid;
  perform public.personal_groups_request('user_VisibilityB',jsonb_build_object('action','respond','inviteId',inv.id,'version',inv.version,'decision','accept','requestId',gen_random_uuid()));
  select version into v from public.personal_groups where id=gid;
  cmd:=jsonb_build_object('action','hideGroup','groupId',gid,'version',v,'hidden',true,'requestId',gen_random_uuid());
  perform public.personal_group_manage('user_VisibilityB',cmd);perform public.personal_group_manage('user_VisibilityB',cmd);
  refused:=false;begin perform public.personal_group_manage('user_VisibilityB',jsonb_set(cmd,'{hidden}','false'));exception when unique_violation then refused:=true;end;
  if not refused then raise exception 'Request id reused with different preference';end if;
  result:=public.personal_group_manage('user_VisibilityB','{"action":"list"}');
  if jsonb_array_length(result->'groups')<>0 or jsonb_array_length(result->'hiddenGroups')<>1 or result->'groupManagement'<>'true'::jsonb then raise exception 'Hide projection';end if;
  if jsonb_array_length(public.personal_group_manage('user_VisibilityA','{"action":"list"}')->'groups')<>1 then raise exception 'Hid another actor';end if;
  perform public.personal_settlement_request('user_VisibilityB',jsonb_build_object('action','ledger','groupId',gid));
  cmd:=jsonb_set(cmd,'{requestId}',to_jsonb(gen_random_uuid()));cmd:=jsonb_set(cmd,'{hidden}','false');perform public.personal_group_manage('user_VisibilityB',cmd);
  refused:=false;begin perform public.personal_group_manage('user_VisibilityB',jsonb_build_object('action','deleteGroup','groupId',gid,'version',v,'requestId',gen_random_uuid()));exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Member deleted another owner group';end if;
  select id into mid from public.personal_group_members where group_id=gid and profile_id=a;
  perform public.personal_ledger_request('user_VisibilityA',jsonb_build_object('action','saveExpenses','groupId',gid,'version',v,'requestId',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('description','Tea','amount',100,'paidById',mid,'date','2026-12-13','participants',jsonb_build_array(mid),'shares',jsonb_build_array(jsonb_build_object('memberId',mid,'amount',100))))));
  select version into v from public.personal_groups where id=gid;
  refused:=false;begin perform public.personal_group_manage('user_VisibilityA',jsonb_build_object('action','deleteGroup','groupId',gid,'version',v,'requestId',gen_random_uuid()));exception when sqlstate 'PVS01' then refused:=true;end;
  if not refused or (select count(*) from private.personal_expense_revisions where group_id=gid)<>1 then raise exception 'Financial history was removed';end if;
  result:=public.personal_groups_request('user_VisibilityA',jsonb_build_object('action','create','name','Payment history fixture','invitees',jsonb_build_array(jsonb_build_object('id',b,'handle','visibility_b')),'requestId',gen_random_uuid()));
  empty_id:=(result->>'groupId')::uuid;select * into inv from public.personal_group_invites where group_id=empty_id;
  perform public.personal_groups_request('user_VisibilityB',jsonb_build_object('action','respond','inviteId',inv.id,'version',inv.version,'decision','accept','requestId',gen_random_uuid()));
  insert into private.personal_settlements(group_id,from_member,to_member,amount,status)
    select empty_id,ma.id,mb.id,100,'cancelled' from public.personal_group_members ma,public.personal_group_members mb where ma.group_id=empty_id and ma.profile_id=a and mb.group_id=empty_id and mb.profile_id=b;
  select version into v from public.personal_groups where id=empty_id;
  refused:=false;begin perform public.personal_group_manage('user_VisibilityA',jsonb_build_object('action','deleteGroup','groupId',empty_id,'version',v,'requestId',gen_random_uuid()));exception when sqlstate 'PVS01' then refused:=true;end;
  if not refused then raise exception 'Payment history was removed';end if;
  result:=public.personal_groups_request('user_VisibilityA',jsonb_build_object('action','create','name','Empty fixture','invitees','[]'::jsonb,'requestId',gen_random_uuid()));empty_id:=(result->>'groupId')::uuid;
  select version into v from public.personal_groups where id=empty_id;
  refused:=false;begin perform public.personal_group_manage('user_VisibilityB',jsonb_build_object('action','hideGroup','groupId',empty_id,'version',v,'requestId',gen_random_uuid(),'hidden',true));exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Nonmember changed a group';end if;
  refused:=false;begin perform public.personal_group_manage('user_VisibilityA',jsonb_build_object('action','deleteGroup','groupId',empty_id,'version',v+1,'requestId',gen_random_uuid()));exception when serialization_failure then refused:=true;end;
  if not refused then raise exception 'Stale deletion';end if;
  cmd:=jsonb_build_object('action','deleteGroup','groupId',empty_id,'version',v,'requestId',gen_random_uuid());
  result:=public.personal_group_manage('user_VisibilityA',cmd);if public.personal_group_manage('user_VisibilityA',cmd)<>result then raise exception 'Retry changed deletion';end if;
  if exists(select 1 from public.personal_groups where id=empty_id and deleted_at is null) or exists(select 1 from public.personal_group_members where group_id=empty_id) then raise exception 'Empty group remained accessible';end if;
  if not exists(select 1 from public.personal_group_events where group_id=empty_id) then raise exception 'Audit trail was erased';end if;
end $test$;
-- Production may still use the original directory RPC; the optional summary is not required.
reset role;
alter function public.personal_account_overview(text) rename to overview_missing_fixture;
set local role service_role;
do $test$
declare result jsonb;
begin
 result:=public.personal_group_manage('user_VisibilityA','{"action":"list"}');
 if result->'groupManagement'<>'true'::jsonb or jsonb_array_length(result->'groups')<>2 then raise exception 'Missing optional overview broke management';end if;
end $test$;
rollback;
