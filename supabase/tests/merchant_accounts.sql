-- Admin SQL check for the merchant_accounts migration: a profile gets one shop, saves by version, can move a guest
-- khata (pay-link claims follow it), and none of it is reachable from the browser roles or by guests. Fictional ids
-- and data only. Everything rolls back.
begin;
-- A fictional anonymous guest with a khata holding one pay link.
insert into auth.users (id, aud, role, is_anonymous) values ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', true);
insert into auth.users (id, aud, role, is_anonymous) values ('00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', false);
insert into public.khata_ledgers (owner_id, version, khata) values ('00000000-0000-4000-8000-0000000000a1', 3,
  '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"ref-fictional-1","token":"tok-fictional-1"}],"paymentEvents":[]}');
insert into private.khata_link_claims (kind, value, merchant_id)
select 'reference', 'ref-fictional-1', merchant_id from public.khata_ledgers where owner_id = '00000000-0000-4000-8000-0000000000a1';
set local role service_role;
do $$
declare made record; moved record; row record; refused boolean; empty jsonb := '{"schema":1,"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}';
begin
  if exists (select 1 from public.merchant_khata_get('user_FictionalM1', true)) then raise exception 'A new profile already had a shop'; end if;
  select * into made from public.merchant_khata_create('user_FictionalM1', empty);
  select * into row from public.merchant_khata_get('user_FictionalM1', false);
  if row.merchant_id <> made.merchant_id or row.role <> 'owner' or row.version <> 1 or row.khata is not null then raise exception 'The new shop was not found as owner'; end if;
  if (select owner_id from public.khata_ledgers where merchant_id = made.merchant_id) is not null then raise exception 'A profile shop had a guest owner'; end if;
  -- One shop per person.
  refused := false;
  begin perform public.merchant_khata_create('user_FictionalM1', empty); exception when unique_violation then refused := true; end;
  if not refused then raise exception 'A second shop was created'; end if;
  -- Saves go by version; a stale version is refused.
  perform public.merchant_khata_save('user_FictionalM1', 1, empty);
  refused := false;
  begin perform public.merchant_khata_save('user_FictionalM1', 1, empty); exception when serialization_failure then refused := true; end;
  if not refused then raise exception 'A stale save was written'; end if;
  refused := false;
  begin perform public.merchant_khata_save('user_FictionalNobody', 1, empty); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'Someone without a shop saved'; end if;
  -- A signed-in (not anonymous) user's khata can't be moved, and nor can a guest with none.
  refused := false;
  begin perform public.merchant_khata_adopt('user_FictionalM2', '00000000-0000-4000-8000-0000000000a2'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'A non-guest khata was moved'; end if;
  -- The guest khata moves with its merchant id, version and pay-link claim.
  select * into moved from public.merchant_khata_adopt('user_FictionalM2', '00000000-0000-4000-8000-0000000000a1');
  if moved.version <> 3 then raise exception 'The moved khata lost its version'; end if;
  if exists (select 1 from public.khata_ledgers where owner_id = '00000000-0000-4000-8000-0000000000a1') then raise exception 'The guest still owns it'; end if;
  refused := false;
  begin perform public.merchant_khata_adopt('user_FictionalM3', '00000000-0000-4000-8000-0000000000a1'); exception when no_data_found then refused := true; end;
  if not refused then raise exception 'The same khata moved twice'; end if;
  -- A new shop can't take a pay link another khata holds.
  refused := false;
  begin perform public.merchant_khata_create('user_FictionalM4', '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"ref-fictional-1"}],"paymentEvents":[]}');
  exception when unique_violation then refused := true; end;
  if not refused then raise exception 'A new shop took another khata''s pay link'; end if;
end $$;
reset role;
-- The pay-link claim followed the moved khata (read as the admin: service_role has no access to the private schema).
do $$
begin
  if (select c.merchant_id from private.khata_link_claims c where c.kind = 'reference' and c.value = 'ref-fictional-1')
    is distinct from (select m.merchant_id from public.merchant_members m join public.profiles p on p.id = m.profile_id
      where p.clerk_user_id = 'user_FictionalM2') then raise exception 'The pay-link claim did not follow'; end if;
end $$;
-- Browser roles reach none of it, and the guest who handed the khata over no longer sees it.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', true);
do $$
declare refused boolean := false;
begin
  begin perform public.merchant_khata_get('user_FictionalM2', true); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'authenticated could read a profile shop'; end if;
  if has_table_privilege('authenticated', 'public.merchant_members', 'select') then raise exception 'authenticated could read memberships'; end if;
  if has_function_privilege('authenticated', 'public.merchant_khata_save(text,bigint,jsonb)', 'execute') or has_function_privilege('anon', 'public.merchant_khata_adopt(text,uuid)', 'execute') then raise exception 'Shop functions open to browsers'; end if;
  if exists (select 1 from public.khata_ledgers) then raise exception 'The old guest still sees the moved khata'; end if;
  refused := false;
  begin perform public.save_khata(3, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}'); exception when serialization_failure then refused := true; end;
  if not refused then raise exception 'The old guest could still save the moved khata'; end if;
end $$;
reset role;
rollback;
