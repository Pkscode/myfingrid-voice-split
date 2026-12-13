-- Invoice evidence uses the existing immutable JSON entry, with no schema change. Fixture writes roll back.
begin;
select * from public.profile_update('user_InvoiceSql','Invoice fixture','invoice_sql_fixture');
set local role service_role;
do $$
declare gid uuid; mid uuid; ver bigint; cmd jsonb; result jsonb; invoice jsonb;
begin
 gid:=(public.personal_groups_request('user_InvoiceSql',jsonb_build_object('action','create','name','Invoice SQL fixture','requestId',gen_random_uuid(),'invitees','[]'::jsonb))->>'groupId')::uuid;
 select id into mid from public.personal_group_members where group_id=gid;
 select version into ver from public.personal_groups where id=gid;
 invoice:=jsonb_build_object('items',jsonb_build_array(jsonb_build_object('name','Tea','amount',10000,'tag','VEG','people',jsonb_build_array(mid),'split',jsonb_build_object('method','percent','entries',jsonb_build_array(jsonb_build_object('memberId',mid,'basisPoints',10000))))),'charges',jsonb_build_array(jsonb_build_object('name','GST','amount',500,'scope','FOOD','basisPoints',500)));
 cmd:=jsonb_build_object('action','saveExpenses','groupId',gid,'version',ver,'requestId',gen_random_uuid(),'items',jsonb_build_array(jsonb_build_object('description','Invoice fixture','amount',10500,'date','2026-12-13','paidById',mid,'participants',jsonb_build_array(mid),'shares',jsonb_build_array(jsonb_build_object('memberId',mid,'amount',10500)),'split',jsonb_build_object('method','exact','entries',jsonb_build_array(jsonb_build_object('memberId',mid,'amount',10500))),'receipt',invoice)));
 perform public.personal_ledger_request('user_InvoiceSql',cmd);
 perform public.personal_ledger_request('user_InvoiceSql',cmd);
 result:=public.personal_ledger_request('user_InvoiceSql',jsonb_build_object('action','ledger','groupId',gid));
 if jsonb_array_length(result->'expenses')<>1 or result->'expenses'->0->'receipt' is distinct from invoice then raise exception 'Invoice evidence was lost or retry duplicated';end if;
 if exists(select 1 from private.current_personal_expenses where group_id=gid and (entry->>'amount')::bigint<>(select sum((s->>'amount')::bigint) from jsonb_array_elements(entry->'shares') s)) then raise exception 'Invoice money does not reconcile';end if;
end $$;
rollback;
