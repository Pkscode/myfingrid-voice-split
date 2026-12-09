-- Admin SQL check for the merchant_staff migration: the owner invites by email, only that address can join as staff,
-- an invitation is used once, staff can't run owner actions, the owner can't be removed and staff can leave. None of it
-- is reachable from the browser roles. Fictional ids, addresses and data only. Everything rolls back.
begin;
set local role service_role;
do $$
declare shop record; joined record; row record; refused boolean; n int; staff_id uuid;
  empty jsonb := '{"schema":1,"merchant":{"name":"Fictional Kirana"},"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}';
begin
  select * into shop from public.merchant_khata_create('user_FictionalOwner', empty);
  -- Only the owner invites; an address is stored lowercase, and asking twice is one invitation.
  perform public.merchant_invite('user_FictionalOwner', 'Staff.One@Example.test');
  perform public.merchant_invite('user_FictionalOwner', 'staff.one@example.test');
  select count(*) into n from public.merchant_invites where merchant_id = shop.merchant_id;
  if n <> 1 then raise exception 'Expected one invitation, found %', n; end if;
  refused := false;
  begin perform public.merchant_invite('user_FictionalStranger', 'x@example.test'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'A non-owner invited someone'; end if;
  -- Malformed addresses are refused by the table.
  refused := false;
  begin perform public.merchant_invite('user_FictionalOwner', 'not-an-address'); exception when check_violation then refused := true; end;
  if not refused then raise exception 'A malformed address was invited'; end if;
  -- At most 10 open invitations.
  for i in 2..10 loop perform public.merchant_invite('user_FictionalOwner', format('staff.%s@example.test', i)); end loop;
  refused := false;
  begin perform public.merchant_invite('user_FictionalOwner', 'staff.11@example.test'); exception when program_limit_exceeded then refused := true; end;
  if not refused then raise exception 'An eleventh invitation was allowed'; end if;
  for i in 2..10 loop perform public.merchant_invite_revoke('user_FictionalOwner', format('staff.%s@example.test', i)); end loop;
  -- Invitations show only for the invited address, with the shop name.
  if exists (select 1 from public.merchant_invites_for('user_FictionalStaff', array['other@example.test'])) then raise exception 'Another address saw the invitation'; end if;
  select * into row from public.merchant_invites_for('user_FictionalStaff', array['STAFF.ONE@example.test']);
  if row.merchant_id <> shop.merchant_id or row.shop_name <> 'Fictional Kirana' then raise exception 'The invited address did not see its invitation'; end if;
  -- Joining needs the invitation for one of the given addresses.
  refused := false;
  begin perform public.merchant_join('user_FictionalStaff', shop.merchant_id, array['other@example.test']); exception when no_data_found then refused := true; end;
  if not refused then raise exception 'Someone joined without an invitation'; end if;
  select * into joined from public.merchant_join('user_FictionalStaff', shop.merchant_id, array['staff.one@example.test']);
  if joined.role <> 'staff' then raise exception 'The invited person did not join as staff'; end if;
  select * into row from public.merchant_khata_get('user_FictionalStaff', false);
  if row.merchant_id <> shop.merchant_id or row.role <> 'staff' then raise exception 'Staff did not reach the shop'; end if;
  -- The invitation is used up.
  if exists (select 1 from public.merchant_invites where merchant_id = shop.merchant_id) then raise exception 'The invitation was not used up'; end if;
  refused := false;
  begin perform public.merchant_join('user_FictionalSecond', shop.merchant_id, array['staff.one@example.test']); exception when no_data_found then refused := true; end;
  if not refused then raise exception 'An invitation was used twice'; end if;
  -- Staff save by version like the owner (the server checks what they may change), but run no owner actions.
  perform public.merchant_khata_save('user_FictionalStaff', 1, empty);
  refused := false;
  begin perform public.merchant_invite('user_FictionalStaff', 'x@example.test'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'Staff invited someone'; end if;
  select m.profile_id into staff_id from public.merchant_members m where m.merchant_id = shop.merchant_id and m.role = 'staff';
  refused := false;
  begin perform public.merchant_member_remove('user_FictionalStaff', staff_id); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'Staff removed a member'; end if;
  -- The team: the owner sees members and invitations; staff see members only.
  perform public.merchant_invite('user_FictionalOwner', 'staff.two@example.test');
  select count(*) into n from public.merchant_team('user_FictionalOwner');
  if n <> 3 then raise exception 'The owner saw % team rows, not 3', n; end if;
  if exists (select 1 from public.merchant_team('user_FictionalStaff') t where t.kind = 'invite') then raise exception 'Staff saw invitations'; end if;
  if exists (select 1 from public.merchant_team('user_FictionalStranger')) then raise exception 'A stranger saw the team'; end if;
  -- A person with a shop can't join another one.
  perform public.merchant_khata_create('user_FictionalOther', empty);
  perform public.merchant_invite('user_FictionalOwner', 'other.owner@example.test');
  refused := false;
  begin perform public.merchant_join('user_FictionalOther', shop.merchant_id, array['other.owner@example.test']); exception when unique_violation then refused := true; end;
  if not refused then raise exception 'Someone joined a second shop'; end if;
  -- The owner can't be removed or leave; staff can be removed, and can leave.
  select m.profile_id into row from public.merchant_members m where m.merchant_id = shop.merchant_id and m.role = 'owner';
  refused := false;
  begin perform public.merchant_member_remove('user_FictionalOwner', row.profile_id); exception when no_data_found then refused := true; end;
  if not refused then raise exception 'The owner was removed'; end if;
  refused := false;
  begin perform public.merchant_leave('user_FictionalOwner'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'The owner left the shop'; end if;
  perform public.merchant_member_remove('user_FictionalOwner', staff_id);
  if exists (select 1 from public.merchant_khata_get('user_FictionalStaff', false)) then raise exception 'Removed staff still reach the shop'; end if;
  perform public.merchant_invite('user_FictionalOwner', 'staff.one@example.test');
  perform public.merchant_join('user_FictionalStaff', shop.merchant_id, array['staff.one@example.test']);
  perform public.merchant_leave('user_FictionalStaff');
  if exists (select 1 from public.merchant_khata_get('user_FictionalStaff', false)) then raise exception 'Staff who left still reach the shop'; end if;
end $$;
reset role;
-- Browser roles reach none of it.
set local role authenticated;
do $$
begin
  if has_table_privilege('authenticated', 'public.merchant_invites', 'select') or has_table_privilege('anon', 'public.merchant_invites', 'select') then raise exception 'A browser role could read invitations'; end if;
  if has_function_privilege('authenticated', 'public.merchant_join(text,uuid,text[])', 'execute') or has_function_privilege('anon', 'public.merchant_invite(text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.merchant_team(text)', 'execute') or has_function_privilege('anon', 'public.merchant_invites_for(text,text[])', 'execute') then raise exception 'A browser role could run staff functions'; end if;
end $$;
reset role;
rollback;
