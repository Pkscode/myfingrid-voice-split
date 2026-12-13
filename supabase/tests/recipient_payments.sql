-- Isolated fixtures, rolled back. Run after the recipient-recorded-payment migration.
begin;
select * from public.profile_update('user_ReceiptOwner','Asha','receipt_asha');
select * from public.profile_update('user_ReceiptDebtor','Kabir','receipt_kabir');
select * from public.profile_update('user_ReceiptOther','Neha','receipt_neha');
set local role service_role;
do $test$
declare gid uuid; a uuid; b uuid; pending_id uuid; v bigint; cmd jsonb; result jsonb; item jsonb; invite record; refused boolean;
begin
  if has_function_privilege('authenticated','public.personal_received_payment_request(text,jsonb)','execute')
    or has_function_privilege('anon','public.personal_received_payment_request(text,jsonb)','execute') then raise exception 'Public receipt permissions';end if;
  result:=public.personal_groups_request('user_ReceiptOwner',jsonb_build_object('action','create','name','Receipt fixture','requestId',gen_random_uuid(),'invitees',
    (select jsonb_agg(jsonb_build_object('id',id,'handle',handle)) from public.profiles where clerk_user_id='user_ReceiptDebtor')));
  gid:=(result->>'groupId')::uuid;
  select m.id into a from public.personal_group_members m where m.group_id=gid;
  select id into b from private.personal_group_guests where group_id=gid;
  select version into v from public.personal_groups where id=gid;
  cmd:=jsonb_build_object('action','recordReceipt','groupId',gid,'version',v,'fromId',b,'amount',1,'requestId',gen_random_uuid());
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOwner',cmd);exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Provisional debtor could settle';end if;
  select * into invite from public.personal_group_invites where group_id=gid;
  perform public.personal_groups_request('user_ReceiptDebtor',jsonb_build_object('action','respond','inviteId',invite.id,'version',invite.version,'decision','accept','requestId',gen_random_uuid()));
  select version into v from public.personal_groups where id=gid;
  item:=jsonb_build_object('description','Dinner','amount',55001,'date','2026-12-13','paidById',a,'participants',jsonb_build_array(b),'shares',jsonb_build_array(jsonb_build_object('memberId',b,'amount',55001)));
  perform public.personal_ledger_request('user_ReceiptOwner',jsonb_build_object('action','saveExpenses','groupId',gid,'version',v,'requestId',gen_random_uuid(),'items',jsonb_build_array(item)));
  v:=v+1;
  cmd:=cmd||jsonb_build_object('version',v,'amount',5025,'requestId',gen_random_uuid());
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOther',cmd);exception when insufficient_privilege then refused:=true;end;
  if not refused then raise exception 'Outsider settled';end if;
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptDebtor',cmd||jsonb_build_object('fromId',a));exception when invalid_parameter_value then refused:=true;end;
  if not refused then raise exception 'Debtor confirmed own outgoing payment';end if;
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOwner',cmd||jsonb_build_object('amount',55002));exception when invalid_parameter_value then refused:=true;end;
  if not refused then raise exception 'Overpayment';end if;
  result:=public.personal_received_payment_request('user_ReceiptOwner',cmd);
  if public.personal_received_payment_request('user_ReceiptOwner',cmd)<>result then raise exception 'Receipt retry changed result';end if;
  if (select count(*) from private.personal_settlements where group_id=gid)<>1
    or (select amount from private.personal_transfer_plan(gid) where debtor=b and creditor=a) is distinct from 49976::bigint then raise exception 'Partial receipt duplicated or lost paise';end if;
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOwner',cmd||jsonb_build_object('amount',5026));exception when unique_violation then refused:=true;end;
  if not refused then raise exception 'Changed retry accepted';end if;
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOwner',cmd||jsonb_build_object('requestId',gen_random_uuid()));exception when serialization_failure then refused:=true;end;
  if not refused then raise exception 'Stale receipt accepted';end if;
  v:=v+1;
  perform public.personal_settlement_request('user_ReceiptDebtor',jsonb_build_object('action','reportPayment','groupId',gid,'version',v,'toId',a,'amount',10000,'requestId',gen_random_uuid()));
  select id into pending_id from private.personal_settlements where group_id=gid and status='pending';
  v:=v+1;cmd:=cmd||jsonb_build_object('version',v,'amount',9000,'requestId',gen_random_uuid());
  refused:=false;begin perform public.personal_received_payment_request('user_ReceiptOwner',cmd);exception when sqlstate 'PVP01' then refused:=true;end;
  if not refused or (select status from private.personal_settlements where id=pending_id)<>'pending' then raise exception 'Mismatched report changed';end if;
  cmd:=cmd||jsonb_build_object('amount',10000,'requestId',gen_random_uuid());
  perform public.personal_received_payment_request('user_ReceiptOwner',cmd);perform public.personal_received_payment_request('user_ReceiptOwner',cmd);
  if (select count(*) from private.personal_settlements where group_id=gid)<>2 or (select status from private.personal_settlements where id=pending_id)<>'confirmed' then raise exception 'Pending report duplicated';end if;
  v:=v+1;cmd:=cmd||jsonb_build_object('version',v,'amount',39976,'requestId',gen_random_uuid());
  perform public.personal_received_payment_request('user_ReceiptOwner',cmd);
  if exists(select 1 from private.personal_transfer_plan(gid)) then raise exception 'Fully received ledger is not settled';end if;
end $test$;
rollback;
