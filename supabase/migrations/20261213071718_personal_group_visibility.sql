-- Personal list preference never removes membership or financial history.
alter table public.personal_group_members add column hidden boolean not null default false;
-- Only the authenticated server role can remove empty groups through the checked RPC below.
alter table public.personal_groups add column deleted_at timestamptz;
grant delete on public.personal_group_members,public.personal_group_invites to service_role;

create function public.personal_group_manage(clerk_user text,command jsonb) returns jsonb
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
    overview:=public.personal_account_overview(clerk_user);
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
