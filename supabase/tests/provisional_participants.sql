-- Fictional accounts only; every row rolls back. Access and financial identity are separate.
begin;
select * from public.profile_update('user_ProvisionalA','Asha','provisional_asha');
select * from public.profile_update('user_ProvisionalB','Kabir','provisional_kabir');
select * from public.profile_update('user_ProvisionalC','Neha','provisional_neha');
set local role service_role;
do $test$
declare gid uuid; a uuid; b uuid; c uuid; bp uuid; cp uuid; bid uuid; cid uuid; v bigint; entry jsonb; cmd jsonb; saved jsonb; snapshot jsonb; result jsonb; refused boolean; empty_id uuid;
begin
  if has_table_privilege('anon','private.personal_group_guests','select') or has_table_privilege('authenticated','private.personal_group_guests','insert')
    or has_table_privilege('authenticated','private.personal_group_participants','select')
    or has_function_privilege('anon','private.personal_financial_group_view(uuid)','execute') then raise exception 'Provisional grants';end if;
  select id into bp from public.profiles where clerk_user_id='user_ProvisionalB';
  select id into cp from public.profiles where clerk_user_id='user_ProvisionalC';
  result:=public.personal_groups_request('user_ProvisionalA',jsonb_build_object('action','create','name','Provisional trip','requestId',gen_random_uuid(),'invitees',jsonb_build_array(
    jsonb_build_object('id',bp,'handle','provisional_kabir'),jsonb_build_object('id',cp,'handle','provisional_neha'))));
  gid:=(result->>'groupId')::uuid;
  select id into a from public.personal_group_members where group_id=gid;
  select id into b from private.personal_group_guests where group_id=gid and profile_id=bp;
  select id into c from private.personal_group_guests where group_id=gid and profile_id=cp;
  select id into bid from public.personal_group_invites where group_id=gid and invited_profile_id=bp;
  select id into cid from public.personal_group_invites where group_id=gid and invited_profile_id=cp;
  if a is null or b is null or c is null or b=c then raise exception 'Participant identity missing';end if;
  result:=public.personal_groups_request('user_ProvisionalA','{"action":"list"}');
  if jsonb_array_length(result->'groups'->0->'members')<>1 or jsonb_array_length(result->'groups'->0->'guests')<>2 then raise exception 'Guests granted membership';end if;
  select version into v from public.personal_groups where id=gid;
  entry:=jsonb_build_array(jsonb_build_object('description','Dinner','amount',90000,'paidById',a,'date','2026-12-13','participants',jsonb_build_array(a,b,c),'shares',jsonb_build_array(
    jsonb_build_object('memberId',a,'amount',30000),jsonb_build_object('memberId',b,'amount',30000),jsonb_build_object('memberId',c,'amount',30000))),
    jsonb_build_object('description','Repairs','amount',50000,'paidById',b,'date','2026-12-13','participants',jsonb_build_array(b,c),'shares',jsonb_build_array(
    jsonb_build_object('memberId',b,'amount',25000),jsonb_build_object('memberId',c,'amount',25000))));
  cmd:=jsonb_build_object('action','saveExpenses','groupId',gid,'version',v,'requestId',gen_random_uuid(),'items',entry);
  refused:=false;begin perform public.personal_ledger_request('user_ProvisionalB',cmd);exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Guest wrote ledger';end if;
  refused:=false;begin perform public.personal_settlement_request('user_ProvisionalB',jsonb_build_object('action','ledger','groupId',gid));exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Guest read ledger';end if;
  refused:=false;begin perform public.personal_ledger_request('user_ProvisionalA',jsonb_set(cmd,'{items,1,paidById}',to_jsonb(gen_random_uuid())));exception when invalid_parameter_value then refused:=true;end;
  if not refused or exists(select 1 from private.current_personal_expenses where group_id=gid) then raise exception 'Invalid guest partially saved';end if;
  saved:=public.personal_ledger_request('user_ProvisionalA',cmd);
  if public.personal_ledger_request('user_ProvisionalA',cmd)<>saved then raise exception 'Guest retry duplicated';end if;
  snapshot:=(select jsonb_agg(e.entry order by e.expense_id) from private.current_personal_expenses e where e.group_id=gid);
  result:=public.personal_settlement_request('user_ProvisionalA',jsonb_build_object('action','ledger','groupId',gid));
  if jsonb_array_length(result->'group'->'members')<>3 or jsonb_array_length(result->'expenses')<>2 then raise exception 'Guest financial view missing';end if;
  if (select amount from private.personal_transfer_plan(gid) where debtor=b and creditor=a) is distinct from 5000::bigint
    or (select amount from private.personal_transfer_plan(gid) where debtor=c and creditor=a) is distinct from 55000::bigint then raise exception 'Guest balance mismatch';end if;
  result:=public.personal_groups_request('user_ProvisionalB','{"action":"list"}');
  if jsonb_array_length(result->'groups')<>0 or jsonb_array_length(result->'invitations')<>1 then raise exception 'Guest access from financial activity';end if;
  if to_regprocedure('public.personal_account_overview(text)') is not null then
    result:=public.personal_account_overview('user_ProvisionalB');
    if result->'positions'<>'{}'::jsonb or result->'activity'<>'[]'::jsonb then raise exception 'Unaccepted account received balances';end if;
  end if;
  -- An owner cannot report/confirm or reveal payment details for a provisional recipient.
  refused:=false;begin perform public.personal_settlement_request('user_ProvisionalA',jsonb_build_object('action','recipientQr','groupId',gid,'version',v+1,'toId',b,'amount',100));exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Guest QR available';end if;
  perform public.personal_groups_request('user_ProvisionalB',jsonb_build_object('action','respond','inviteId',bid,'version',1,'decision','accept','requestId',gen_random_uuid()));
  if not exists(select 1 from public.personal_group_members where group_id=gid and profile_id=bp and id=b)
    or exists(select 1 from private.personal_group_guests where group_id=gid and profile_id=bp) then raise exception 'Acceptance changed participant ID';end if;
  if snapshot is distinct from (select jsonb_agg(e.entry order by e.expense_id) from private.current_personal_expenses e where e.group_id=gid) then raise exception 'Acceptance rewrote expenses';end if;
  if public.personal_ledger_request('user_ProvisionalA',cmd)<>saved then raise exception 'Post-acceptance acknowledgement retry changed';end if;
  refused:=false;begin perform public.personal_ledger_request('user_ProvisionalA',cmd||jsonb_build_object('requestId',gen_random_uuid()));exception when serialization_failure then refused:=true;end;
  if not refused then raise exception 'Stale post-acceptance write';end if;
  select version into v from public.personal_groups where id=gid;
  perform public.personal_settlement_request('user_ProvisionalB',jsonb_build_object('action','reportPayment','groupId',gid,'version',v,'requestId',gen_random_uuid(),'toId',a,'amount',5000));
  perform public.personal_settlement_request('user_ProvisionalA',jsonb_build_object('action','answerPayment','groupId',gid,'version',v+1,'requestId',gen_random_uuid(),'paymentId',(select id from private.personal_settlements where group_id=gid),'decision','confirm'));
  if exists(select 1 from private.personal_transfer_plan(gid) where debtor=b) or (select amount from private.personal_transfer_plan(gid) where debtor=c and creditor=a)<>55000 then raise exception 'Joined payment mismatch';end if;
  -- Declining, expiry and reinviting never remove shares or reuse a different identity.
  perform public.personal_groups_request('user_ProvisionalC',jsonb_build_object('action','respond','inviteId',cid,'version',1,'decision','decline','requestId',gen_random_uuid()));
  select version into v from public.personal_groups where id=gid;
  perform public.personal_groups_request('user_ProvisionalA',jsonb_build_object('action','invite','groupId',gid,'version',v,'requestId',gen_random_uuid(),'invitees',jsonb_build_array(jsonb_build_object('id',cp,'handle','provisional_neha'))));
  if (select id from private.personal_group_guests where group_id=gid and profile_id=cp)<>c then raise exception 'Reinvite changed participant';end if;
  update public.personal_group_invites set expires_at=now()-interval '1 second' where group_id=gid and invited_profile_id=cp and status='pending';
  select id into cid from public.personal_group_invites where group_id=gid and invited_profile_id=cp and status='pending';
  refused:=false;begin perform public.personal_groups_request('user_ProvisionalC',jsonb_build_object('action','respond','inviteId',cid,'version',1,'decision','accept','requestId',gen_random_uuid()));exception when serialization_failure then refused:=true;end;
  if not refused then raise exception 'Expired guest accepted';end if;
  select version into v from public.personal_groups where id=gid;
  perform public.personal_groups_request('user_ProvisionalA',jsonb_build_object('action','invite','groupId',gid,'version',v,'requestId',gen_random_uuid(),'invitees',jsonb_build_array(jsonb_build_object('id',cp,'handle','provisional_neha'))));
  select id into cid from public.personal_group_invites where group_id=gid and invited_profile_id=cp and status='pending';
  select version into v from public.personal_groups where id=gid;
  perform public.personal_groups_request('user_ProvisionalA',jsonb_build_object('action','revoke','groupId',gid,'inviteId',cid,'version',v,'requestId',gen_random_uuid()));
  if (select id from private.personal_group_guests where group_id=gid and profile_id=cp)<>c then raise exception 'Revocation erased financial identity';end if;
  refused:=false;begin perform public.personal_ledger_request('user_ProvisionalC',jsonb_build_object('action','ledger','groupId',gid));exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Reinvite granted access';end if;
  select version into v from public.personal_groups where id=gid;
  refused:=false;begin perform public.personal_group_manage('user_ProvisionalA',jsonb_build_object('action','deleteGroup','groupId',gid,'version',v,'requestId',gen_random_uuid()));exception when sqlstate 'PVS01' then refused:=true;end;
  if not refused then raise exception 'Guest history deleted';end if;
  result:=public.personal_groups_request('user_ProvisionalA',jsonb_build_object('action','create','name','Empty provisional group','requestId',gen_random_uuid(),'invitees',jsonb_build_array(jsonb_build_object('id',cp,'handle','provisional_neha'))));
  empty_id:=(result->>'groupId')::uuid;
  select version into v from public.personal_groups where id=gid;
  refused:=false;begin perform public.personal_ledger_request('user_ProvisionalA',jsonb_set(cmd||jsonb_build_object('requestId',gen_random_uuid(),'version',v),'{items,1,paidById}',to_jsonb((select id from private.personal_group_guests where group_id=empty_id))));exception when invalid_parameter_value then refused:=true;end;
  if not refused or (select count(*) from private.current_personal_expenses where group_id=gid)<>2 then raise exception 'Foreign provisional identity saved';end if;
  perform public.personal_group_manage('user_ProvisionalA',jsonb_build_object('action','deleteGroup','groupId',empty_id,'version',2,'requestId',gen_random_uuid()));
  if exists(select 1 from private.personal_group_guests where group_id=empty_id) then raise exception 'Empty deletion retained provisional entries';end if;
end $test$;
rollback;
