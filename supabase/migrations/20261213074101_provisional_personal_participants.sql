-- Provisional financial participants do not grant account access. Only an accepted member can write.
-- A later acceptance adopts the same stable ID; immutable expense revisions never change.
create table private.personal_group_guests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.personal_groups(id),
  profile_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(group_id,profile_id)
);
alter table private.personal_group_guests enable row level security;
revoke all on private.personal_group_guests from public,anon,authenticated,service_role;
grant select,insert,delete on private.personal_group_guests to service_role;
insert into private.personal_group_guests(group_id,profile_id,created_at)
  select i.group_id,i.invited_profile_id,i.created_at from public.personal_group_invites i
  join public.personal_groups g on g.id=i.group_id
  where g.deleted_at is null and i.status='pending' and i.expires_at>now()
    and not exists(select 1 from public.personal_group_members m where m.group_id=i.group_id and m.profile_id=i.invited_profile_id);
create view private.personal_group_participants with (security_invoker=true) as
  select id,group_id,profile_id from public.personal_group_members
  union all select id,group_id,profile_id from private.personal_group_guests;
revoke all on private.personal_group_participants from public,anon,authenticated,service_role;
grant select on private.personal_group_participants to service_role;

create or replace function private.personal_group_view(target uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',g.id,'name',g.name,'ownerId',g.owner_profile_id,'version',g.version,
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'profileId',p.id,'handle',p.handle,'displayName',p.display_name) order by m.joined_at,m.id)
      from public.personal_group_members m join public.profiles p on p.id=m.profile_id where m.group_id=g.id),'[]'::jsonb),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'profileId',p.id,'handle',p.handle,'displayName',p.display_name,'pending',true) order by q.created_at,q.id)
      from private.personal_group_guests q join public.profiles p on p.id=q.profile_id where q.group_id=g.id),'[]'::jsonb),
    'invites',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'profileId',p.id,'handle',p.handle,'displayName',p.display_name,'invitedBy',i.invited_by,'version',i.version,'expiresAt',i.expires_at) order by i.created_at,i.id)
      from public.personal_group_invites i join public.profiles p on p.id=i.invited_profile_id where i.group_id=g.id and i.status='pending' and i.expires_at>now()),'[]'::jsonb))
  from public.personal_groups g where g.id=target;
$$;
revoke all on function private.personal_group_view(uuid) from public,anon,authenticated;
grant execute on function private.personal_group_view(uuid) to service_role;

-- Directory members remain accepted-only. Financial calculations also retain provisional entries.
create function private.personal_financial_group_view(target uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select g||jsonb_build_object('members',(g->'members')||(g->'guests')) from (select private.personal_group_view(target) g) x;
$$;
revoke all on function private.personal_financial_group_view(uuid) from public,anon,authenticated;
grant execute on function private.personal_financial_group_view(uuid) to service_role;

create or replace function public.personal_groups_request(clerk_user text, command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  v_actor uuid; actor_handle text; operation text:=command->>'action'; result jsonb;
  request uuid; target uuid; invite uuid; expected bigint; g public.personal_groups%rowtype;
  incoming public.personal_group_invites%rowtype; previous private.personal_group_requests%rowtype;
  item jsonb; person uuid; person_handle text; used integer; v_kind text; v_bucket timestamptz:=date_trunc('minute',now());
  invitees jsonb:=command->'invitees'; event_kind text;
begin
  select p.id,p.handle into v_actor,actor_handle from public.profiles p where p.clerk_user_id=clerk_user;
  if v_actor is null or actor_handle is null then raise exception 'Complete your profile' using errcode='42501'; end if;
  if jsonb_typeof(command)<>'object' then raise exception 'Invalid command' using errcode='22023'; end if;
  if operation='list' then
    return jsonb_build_object('groups',coalesce((select jsonb_agg(private.personal_group_view(x.id) order by x.created_at desc,x.id)
      from public.personal_groups x join public.personal_group_members m on m.group_id=x.id where m.profile_id=v_actor),'[]'::jsonb),
      'invitations',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'groupId',gx.id,'groupName',gx.name,'version',i.version,'expiresAt',i.expires_at,
        'inviterHandle',p.handle,'members',(private.personal_group_view(gx.id)->'members')) order by i.created_at desc,i.id)
        from public.personal_group_invites i join public.personal_groups gx on gx.id=i.group_id join public.profiles p on p.id=i.invited_by
        where i.invited_profile_id=v_actor and i.status='pending' and i.expires_at>now()),'[]'::jsonb));
  end if;
  if operation not in ('lookup','create','invite','respond','revoke') then raise exception 'Invalid action' using errcode='22023'; end if;
  if operation<>'lookup' then
    request:=(command->>'requestId')::uuid;
    if request is null then raise exception 'Request required' using errcode='22023'; end if;
    -- Same v_actor+request serializes duplicate events without blocking unrelated accounts.
    perform pg_advisory_xact_lock(hashtextextended(v_actor::text||request::text,0));
    select * into previous from private.personal_group_requests r where r.actor=v_actor and r.request_id=request;
    if found then
      if previous.command<>command then raise exception 'Reused request' using errcode='23505'; end if;
      return previous.result;
    end if;
  end if;
  v_kind:=case when operation='lookup' then 'lookup' else 'write' end;
  insert into private.personal_group_limits as limits(actor,bucket,kind,uses) values(v_actor,v_bucket,v_kind,1)
    on conflict(actor,bucket,kind) do update set uses=limits.uses+1 returning uses into used;
  if used>(case when v_kind='lookup' then 30 else 20 end) then raise exception 'Rate limit' using errcode='54000'; end if;
  delete from private.personal_group_limits l where l.actor=v_actor and l.bucket<now()-interval '1 day';
  if operation='lookup' then
    if command->>'handle' !~ '^[a-z0-9_]{3,20}$' then raise exception 'Invalid handle' using errcode='22023'; end if;
    select jsonb_build_object('id',p.id,'handle',p.handle,'displayName',p.display_name) into result from public.profiles p where p.handle=command->>'handle';
    return jsonb_build_object('person',result);
  end if;
  if operation in ('create','invite') then
    if jsonb_typeof(invitees) is distinct from 'array' or jsonb_array_length(invitees)>19 or (operation='invite' and jsonb_array_length(invitees)=0) then raise exception 'Invalid people' using errcode='22023'; end if;
    if (select count(distinct x->>'id') from jsonb_array_elements(invitees) x)<>jsonb_array_length(invitees) then raise exception 'Duplicate people' using errcode='22023'; end if;
    if operation='create' then
      if command->>'name' is null or char_length(btrim(command->>'name')) not between 1 and 60 or command->>'name' ~ '[<>[:cntrl:]]' then raise exception 'Invalid name' using errcode='22023'; end if;
      perform pg_advisory_xact_lock(hashtextextended('personal-owner:'||v_actor::text,0));
      if (select count(*) from public.personal_group_members where profile_id=v_actor)>=100 then raise exception 'Group limit' using errcode='54000'; end if;
      insert into public.personal_groups(name,owner_profile_id) values(btrim(command->>'name'),v_actor) returning * into g;
      target:=g.id;
      insert into public.personal_group_members(group_id,profile_id) values(target,v_actor);
      insert into public.personal_group_events(group_id,actor_profile_id,kind,entity_id,request_id) values(target,v_actor,'created',target,request);
    else
      target:=(command->>'groupId')::uuid; expected:=(command->>'version')::bigint;
      select * into g from public.personal_groups where id=target for update;
      if not found or not exists(select 1 from public.personal_group_members where group_id=target and profile_id=v_actor) then raise exception 'Not a member' using errcode='42501'; end if;
      if expected is null or g.version<>expected then raise exception 'Stale group' using errcode='40001'; end if;
    end if;
    -- Expired invites consume no seats and may be invited again under a new request.
    update public.personal_group_invites set status='revoked',version=version+1 where group_id=target and status='pending' and expires_at<=now();
    if (select count(*) from public.personal_group_members where group_id=target)+(select count(*) from private.personal_group_guests where group_id=target)+(select count(*) from jsonb_array_elements(invitees) x where not exists(select 1 from private.personal_group_guests q where q.group_id=target and q.profile_id=(x->>'id')::uuid))>20 then raise exception 'Member limit' using errcode='54000'; end if;
    for item in select value from jsonb_array_elements(invitees) order by value->>'id' loop
      person:=(item->>'id')::uuid;
      select handle into person_handle from public.profiles where id=person;
      if person_handle is null then raise exception 'Account unavailable' using errcode='P0002'; end if;
      if person_handle is distinct from item->>'handle' then raise exception 'Username changed' using errcode='40001'; end if;
      if person=v_actor or exists(select 1 from public.personal_group_members where group_id=target and profile_id=person) or exists(select 1 from public.personal_group_invites where group_id=target and invited_profile_id=person and status='pending') then raise exception 'Already a member or invited' using errcode='22023'; end if;
      perform pg_advisory_xact_lock(hashtextextended('personal-invite:'||person::text,0));
      if (select count(*) from public.personal_group_invites where invited_profile_id=person and status='pending' and expires_at>now())>=100 then raise exception 'Invitation limit' using errcode='54000';end if;
      insert into public.personal_group_invites(group_id,invited_profile_id,invited_by) values(target,person,v_actor) returning id into invite;
      insert into private.personal_group_guests(group_id,profile_id) values(target,person) on conflict(group_id,profile_id) do nothing;
      insert into public.personal_group_events(group_id,actor_profile_id,kind,entity_id,request_id) values(target,v_actor,'invited',invite,request);
    end loop;
  else
    invite:=(command->>'inviteId')::uuid; expected:=(command->>'version')::bigint;
    select group_id into target from public.personal_group_invites where id=invite;
    select * into g from public.personal_groups where id=target for update;
    select * into incoming from public.personal_group_invites where id=invite for update;
    if incoming.id is null then raise exception 'Invitation unavailable' using errcode='P0002'; end if;
    if operation='respond' then
      if incoming.invited_profile_id<>v_actor then raise exception 'Not your invitation' using errcode='42501'; end if;
      if incoming.version<>expected or expected is null or incoming.status<>'pending' or incoming.expires_at<=now() then raise exception 'Invitation changed' using errcode='40001'; end if;
      if command->>'decision' not in ('accept','decline') or command->>'decision' is null then raise exception 'Invalid response' using errcode='22023'; end if;
      event_kind:=case when command->>'decision'='accept' then 'accepted' else 'declined' end;
      if event_kind='accepted' then
        perform pg_advisory_xact_lock(hashtextextended('personal-owner:'||v_actor::text,0));
        if (select count(*) from public.personal_group_members where profile_id=v_actor)>=100 then raise exception 'Group limit' using errcode='54000'; end if;
        insert into public.personal_group_members(id,group_id,profile_id) values(coalesce((select id from private.personal_group_guests where group_id=target and profile_id=v_actor),gen_random_uuid()),target,v_actor);
        delete from private.personal_group_guests where group_id=target and profile_id=v_actor;
      end if;
    else
      if target is distinct from (command->>'groupId')::uuid or not exists(select 1 from public.personal_group_members where group_id=target and profile_id=v_actor) then raise exception 'Not a member' using errcode='42501'; end if;
      if incoming.invited_by<>v_actor and g.owner_profile_id<>v_actor then raise exception 'Only inviter or owner' using errcode='42501'; end if;
      if g.version<>expected or expected is null or incoming.status<>'pending' then raise exception 'Invitation changed' using errcode='40001'; end if;
      event_kind:='revoked';
    end if;
    update public.personal_group_invites set status=event_kind,version=version+1 where id=invite;
    insert into public.personal_group_events(group_id,actor_profile_id,kind,entity_id,request_id) values(target,v_actor,event_kind,invite,request);
  end if;
  update public.personal_groups set version=version+1 where id=target;
  result:=jsonb_build_object('groupId',target);
  insert into private.personal_group_requests(actor,request_id,command,result) values(v_actor,request,command,result);
  return result;
end $$;
revoke all on function public.personal_groups_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_groups_request(text,jsonb) to service_role;

create or replace function public.personal_ledger_request(clerk_user text, command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  gid uuid := (command->>'groupId')::uuid;
  v_actor uuid; ver bigint; req uuid; prior private.personal_group_requests%rowtype;
  old private.personal_expense_revisions%rowtype; item jsonb; eid uuid; result jsonb; n integer;
begin
  select p.id into v_actor from public.profiles p join public.personal_group_members m on m.profile_id=p.id
    where p.clerk_user_id=clerk_user and m.group_id=gid;
  if v_actor is null then raise insufficient_privilege; end if;
  if command->>'action'='ledger' then
    return (select jsonb_build_object('group',private.personal_financial_group_view(gid),
      'expenses',coalesce(jsonb_agg(e.entry || jsonb_build_object('id',e.expense_id,'revision',e.revision,
        'createdBy',e.author,'updatedBy',e.editor) order by e.saved_at,e.expense_id) filter(where e.expense_id is not null),'[]'::jsonb))
      from private.current_personal_expenses e where e.group_id=gid);
  end if;
  if command->>'action' is distinct from 'saveExpenses' then raise invalid_parameter_value; end if;
  req := (command->>'requestId')::uuid;
  if req is null then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text||req::text,0));
  select * into prior from private.personal_group_requests r where r.actor=v_actor and r.request_id=req;
  if found then
    if prior.command<>command then raise unique_violation; end if;
    return prior.result;
  end if;
  select version into ver from public.personal_groups where id=gid for update;
  if ver is distinct from (command->>'version')::bigint then raise serialization_failure; end if;
  if jsonb_typeof(command->'items') is distinct from 'array' or jsonb_array_length(command->'items') not between 1 and 10 then raise invalid_parameter_value; end if;
  if (select count(*) from private.personal_expense_revisions where group_id=gid)+jsonb_array_length(command->'items')>10000 then raise program_limit_exceeded; end if;
  for item in select value from jsonb_array_elements(command->'items') loop
    n:=jsonb_array_length(item->'shares');
    if n is null or n not between 1 and 20 or jsonb_array_length(item->'participants')<>n
      or coalesce(length(btrim(item->>'description')),0) not between 1 and 120
      or coalesce((item->>'amount')::bigint,0) not between 1 and 1000000000
      or not exists(select 1 from private.personal_group_participants where group_id=gid and id=(item->>'paidById')::uuid)
      or exists(select 1 from jsonb_array_elements(item->'shares') with ordinality s(v,k)
        where not exists(select 1 from private.personal_group_participants where group_id=gid and id=(s.v->>'memberId')::uuid)
          or (item->'participants'->>((k-1)::int)) is distinct from s.v->>'memberId' or coalesce((s.v->>'amount')::bigint,-1)<0)
      or (select count(distinct v->>'memberId') from jsonb_array_elements(item->'shares') v)<>n
      or (select sum((v->>'amount')::bigint) from jsonb_array_elements(item->'shares') v) is distinct from (item->>'amount')::bigint
    then raise invalid_parameter_value; end if;
    eid:=coalesce((item->>'editId')::uuid,gen_random_uuid());
    select * into old from private.current_personal_expenses where group_id=gid and expense_id=eid;
    if item ? 'editId' and (not found or old.revision is distinct from (item->>'baseVersion')::integer) then raise serialization_failure; end if;
    insert into private.personal_expense_revisions(group_id,expense_id,revision,author,editor,entry)
      values(gid,eid,coalesce(old.revision,0)+1,coalesce(old.author,v_actor),v_actor,item-'editId'-'baseVersion');
  end loop;
  update public.personal_groups set version=version+1 where id=gid;
  result:=jsonb_build_object('groupId',gid,'version',ver+1);
  insert into private.personal_group_requests(actor,request_id,command,result) values(v_actor,req,command,result);
  return result;
end $$;
revoke all on function public.personal_ledger_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_ledger_request(text,jsonb) to service_role;

create or replace function private.personal_transfer_plan(gid uuid) returns table(debtor uuid,creditor uuid,amount bigint)
language sql stable security invoker set search_path='' as $$
  with movements as (
    select (e.entry->>'paidById')::uuid id,(e.entry->>'amount')::bigint delta from private.current_personal_expenses e where e.group_id=gid
    union all select (s->>'memberId')::uuid,-(s->>'amount')::bigint from private.current_personal_expenses e cross join lateral jsonb_array_elements(e.entry->'shares') s where e.group_id=gid
    union all select from_member,amount from private.personal_settlements where group_id=gid and status='confirmed'
    union all select to_member,-amount from private.personal_settlements where group_id=gid and status='confirmed'
  ), nets as (
    select (p.member->>'id')::uuid id,p.position,sum(v.delta) net from movements v join jsonb_array_elements(private.personal_financial_group_view(gid)->'members') with ordinality p(member,position) on (p.member->>'id')::uuid=v.id group by p.member,p.position
  ), intervals as (
    select id,net,sum(abs(net)) over(partition by (net>0) order by abs(net) desc,position rows unbounded preceding) finish from nets where net<>0
  )
  select d.id,c.id,(least(d.finish,c.finish)-greatest(d.finish+d.net,c.finish-c.net))::bigint from intervals d cross join intervals c
    where d.net<0 and c.net>0 and least(d.finish,c.finish)>greatest(d.finish+d.net,c.finish-c.net)
$$;
revoke all on function private.personal_transfer_plan(uuid) from public,anon,authenticated;
grant execute on function private.personal_transfer_plan(uuid) to service_role;

create or replace function public.personal_settlement_request(clerk_user text, command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  gid uuid:=(command->>'groupId')::uuid; action text:=command->>'action'; aid uuid; member uuid; other uuid;
  quantity bigint; owing bigint; ver bigint; req uuid; prior private.personal_group_requests%rowtype;
  payment private.personal_settlements%rowtype; result jsonb; recipient public.profiles%rowtype;
begin
  select m.id,p.id into member,aid from public.personal_group_members m join public.profiles p on p.id=m.profile_id where p.clerk_user_id=clerk_user and m.group_id=gid;
  if member is null then raise insufficient_privilege; end if;
  if action='ledger' then
    perform 1 from public.personal_groups where id=gid for share;
    return public.personal_ledger_request(clerk_user,command) || jsonb_build_object(
      'shareQr',coalesce((select share_qr from private.personal_payment_preferences where profile_id=aid),false),
      'settlements',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'fromId',p.from_member,'toId',p.to_member,'amount',p.amount,'status',p.status) order by p.reported_at,p.id)
        from private.personal_settlements p where p.group_id=gid),'[]'::jsonb));
  end if;
  if action not in ('shareQr','recipientQr','reportPayment','answerPayment') or action is null then raise invalid_parameter_value; end if;
  if action<>'recipientQr' then
    req:=(command->>'requestId')::uuid;if req is null then raise invalid_parameter_value;end if;
    perform pg_advisory_xact_lock(hashtextextended(aid::text||req::text,0));
    select * into prior from private.personal_group_requests r where r.actor=aid and r.request_id=req;
    if found then
      if prior.command<>command then raise unique_violation;end if;
      return prior.result;
    end if;
  end if;
  select version into ver from public.personal_groups where id=gid for update;
  if (command->>'version')::bigint is distinct from ver then raise serialization_failure;end if;
  result:=jsonb_build_object('groupId',gid);
  if action='shareQr' then
    if jsonb_typeof(command->'enabled') is distinct from 'boolean' then raise invalid_parameter_value;end if;
    insert into private.personal_payment_preferences(profile_id,share_qr) values(aid,(command->>'enabled')::boolean)
      on conflict(profile_id) do update set share_qr=excluded.share_qr;
  elsif action in ('recipientQr','reportPayment') then
    quantity:=(command->>'amount')::bigint;other:=(command->>'toId')::uuid;
    -- Provisional participants have no authority to report/confirm payments or expose a QR.
    if not exists(select 1 from public.personal_group_members where group_id=gid and id=other) then raise insufficient_privilege;end if;
    select t.amount into owing from private.personal_transfer_plan(gid) t where t.debtor=member and t.creditor=other;
    if owing is null or quantity is null or quantity not between 1 and least(owing,1000000000) then raise invalid_parameter_value;end if;
    if action='recipientQr' then
      select p.* into recipient from public.personal_group_members m join public.profiles p on p.id=m.profile_id
        join private.personal_payment_preferences o on o.profile_id=p.id and o.share_qr where m.id=other and m.group_id=gid;
      if recipient.upi_ciphertext is null then return jsonb_build_object('recipient',null);end if;
      return jsonb_build_object('recipient',jsonb_build_object('id',recipient.id,'handle',recipient.handle,
        'ciphertext',recipient.upi_ciphertext,'iv',recipient.upi_iv,'keyVersion',recipient.upi_key_version));
    end if;
    insert into private.personal_settlements(group_id,from_member,to_member,amount) values(gid,member,other,quantity);
  else
    select * into payment from private.personal_settlements where id=(command->>'paymentId')::uuid and group_id=gid for update;
    if not found then raise insufficient_privilege;end if;
    if command->>'decision'='cancel' then
      if member<>payment.from_member then raise insufficient_privilege;end if;
    elsif command->>'decision' in ('confirm','decline') then
      if member<>payment.to_member then raise insufficient_privilege;end if;
    else raise invalid_parameter_value;end if;
    if payment.status<>'pending' then raise serialization_failure;end if;
    if command->>'decision'='confirm' then
      select t.amount into owing from private.personal_transfer_plan(gid) t where t.debtor=payment.from_member and t.creditor=payment.to_member;
      if owing is null or payment.amount>owing then raise serialization_failure;end if;
    end if;
    update private.personal_settlements set status=case command->>'decision' when 'confirm' then 'confirmed' when 'cancel' then 'cancelled' else 'declined' end,
      answered_at=now() where id=payment.id;
  end if;
  if action<>'shareQr' then update public.personal_groups set version=version+1 where id=gid;end if;
  insert into private.personal_group_requests(actor,request_id,command,result) values(aid,req,command,result);
  return result;
end $$;
revoke all on function public.personal_settlement_request(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_settlement_request(text,jsonb) to service_role;

-- Keep group controls usable when the optional account summary has not been deployed.
create or replace function public.personal_group_manage(clerk_user text,command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare aid uuid; gid uuid; req uuid; g public.personal_groups%rowtype;
  prior private.personal_group_requests%rowtype; result jsonb; overview jsonb; used integer;
  operation text:=command->>'action'; expected bigint;
begin
  select id into aid from public.profiles where clerk_user_id=clerk_user and handle is not null;
  if aid is null then raise insufficient_privilege;end if;
  if jsonb_typeof(command) is distinct from 'object' then raise invalid_parameter_value;end if;
  if operation='list' then
    if command<>'{"action":"list"}'::jsonb then raise invalid_parameter_value;end if;
    if to_regprocedure('public.personal_account_overview(text)') is null then
      overview:=public.personal_groups_request(clerk_user,'{"action":"list"}'::jsonb);
    else
      overview:=public.personal_account_overview(clerk_user);
    end if;
    return overview||jsonb_build_object('groupManagement',true,
      'groups',coalesce((select jsonb_agg(x) from jsonb_array_elements(overview->'groups') x where exists(
        select 1 from public.personal_group_members m where m.group_id=(x->>'id')::uuid and m.profile_id=aid and not m.hidden)),'[]'::jsonb),
      'hiddenGroups',coalesce((select jsonb_agg(x) from jsonb_array_elements(overview->'groups') x where exists(
        select 1 from public.personal_group_members m where m.group_id=(x->>'id')::uuid and m.profile_id=aid and m.hidden)),'[]'::jsonb));
  end if;
  if operation not in ('hideGroup','deleteGroup') or operation is null then raise invalid_parameter_value;end if;
  if (operation='hideGroup' and (command-array['action','groupId','requestId','version','hidden']<>'{}'::jsonb or (select count(*) from jsonb_object_keys(command))<>5 or jsonb_typeof(command->'hidden') is distinct from 'boolean'))
    or (operation='deleteGroup' and (command-array['action','groupId','requestId','version']<>'{}'::jsonb or (select count(*) from jsonb_object_keys(command))<>4)) then raise invalid_parameter_value;end if;
  gid:=(command->>'groupId')::uuid;req:=(command->>'requestId')::uuid;expected:=(command->>'version')::bigint;
  if gid is null or req is null or expected is null then raise invalid_parameter_value;end if;
  perform pg_advisory_xact_lock(hashtextextended(aid::text||req::text,0));
  select * into prior from private.personal_group_requests where actor=aid and request_id=req;
  if found then
    if prior.command<>command then raise unique_violation;end if;
    return prior.result;
  end if;
  select * into g from public.personal_groups where id=gid for update;
  if g.id is null or g.deleted_at is not null then raise no_data_found;end if;
  if not exists(select 1 from public.personal_group_members where group_id=gid and profile_id=aid) then raise insufficient_privilege;end if;
  if g.version<>expected then raise serialization_failure;end if;
  insert into private.personal_group_limits as limits(actor,bucket,kind,uses) values(aid,date_trunc('minute',now()),'write',1)
    on conflict(actor,bucket,kind) do update set uses=limits.uses+1 returning uses into used;
  if used>20 then raise program_limit_exceeded;end if;
  if operation='hideGroup' then
    update public.personal_group_members set hidden=(command->>'hidden')::boolean where group_id=gid and profile_id=aid;
  else
    if g.owner_profile_id<>aid then raise insufficient_privilege;end if;
    if exists(select 1 from private.personal_expense_revisions where group_id=gid)
      or exists(select 1 from private.personal_settlements where group_id=gid) then
      raise exception 'Group has financial history' using errcode='PVS01';
    end if;
    delete from private.personal_group_guests where group_id=gid;
    delete from public.personal_group_invites where group_id=gid;
    delete from public.personal_group_members where group_id=gid;
    -- Retain the audit trail and tombstone; remove access rather than rewriting events.
    update public.personal_groups set deleted_at=now(),version=version+1 where id=gid;
  end if;
  result:=jsonb_build_object('groupId',gid);
  insert into private.personal_group_requests(actor,request_id,command,result) values(aid,req,command,result);
  return result;
end $$;
revoke all on function public.personal_group_manage(text,jsonb) from public,anon,authenticated;
grant execute on function public.personal_group_manage(text,jsonb) to service_role;
