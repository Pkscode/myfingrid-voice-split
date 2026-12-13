-- Recipient-initiated recording keeps the existing recipient-only confirmation boundary.
-- The caller is the recipient; fromId can name only an accepted debtor in this group.
create function public.personal_received_payment_request(clerk_user text, command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  gid uuid:=(command->>'groupId')::uuid; debtor_id uuid:=(command->>'fromId')::uuid;
  quantity bigint:=(command->>'amount')::bigint; req uuid:=(command->>'requestId')::uuid;
  member uuid; aid uuid; ver bigint; owing bigint; prior private.personal_group_requests%rowtype;
  payment private.personal_settlements%rowtype; result jsonb;
begin
  if command->>'action' is distinct from 'recordReceipt' or req is null then raise invalid_parameter_value;end if;
  select m.id,p.id into member,aid from public.personal_group_members m join public.profiles p on p.id=m.profile_id
    where p.clerk_user_id=clerk_user and m.group_id=gid;
  if member is null or not exists(select 1 from public.personal_group_members where group_id=gid and id=debtor_id) then raise insufficient_privilege;end if;
  perform pg_advisory_xact_lock(hashtextextended(aid::text||req::text,0));
  select * into prior from private.personal_group_requests r where r.actor=aid and r.request_id=req;
  if found then
    if prior.command<>command then raise unique_violation;end if;
    return prior.result;
  end if;
  select version into ver from public.personal_groups where id=gid for update;
  if (command->>'version')::bigint is distinct from ver then raise serialization_failure;end if;
  select t.amount into owing from private.personal_transfer_plan(gid) t where t.debtor=debtor_id and t.creditor=member;
  if owing is null or quantity is null or quantity not between 1 and least(owing,1000000000) then raise invalid_parameter_value;end if;
  select * into payment from private.personal_settlements where group_id=gid and from_member=debtor_id and to_member=member and status='pending' for update;
  if found then
    -- Confirm a matching payer report once. A different amount requires explicit report review.
    if payment.amount<>quantity then raise exception 'Review pending payment first' using errcode='PVP01';end if;
    update private.personal_settlements set status='confirmed',answered_at=now() where id=payment.id;
  else
    insert into private.personal_settlements(group_id,from_member,to_member,amount,status,answered_at)
      values(gid,debtor_id,member,quantity,'confirmed',now());
  end if;
  update public.personal_groups set version=version+1 where id=gid;
  result:=jsonb_build_object('groupId',gid);
  insert into private.personal_group_requests(actor,request_id,command,result) values(aid,req,command,result);
  return result;
end $$;
revoke all on function public.personal_received_payment_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_received_payment_request(text,jsonb) to service_role;
