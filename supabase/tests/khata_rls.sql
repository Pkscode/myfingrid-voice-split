-- Admin SQL check for the server-backed khata (Phase 9): two fictional merchants can't see or change each other's
-- khata, stale saves are refused, and only the service role can look a khata up by pay link. With the link-claims
-- migration: one merchant can't save another's pay link, and a disputed link is never routed. Everything rolls back.
begin;
insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000009a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000009b2', 'authenticated', 'authenticated');
do $$
begin
  if has_function_privilege('anon', 'public.save_khata(bigint,jsonb)', 'execute') then raise exception 'Anonymous save access'; end if;
  if has_function_privilege('authenticated', 'public.khata_service_find(text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.khata_service_save(uuid,bigint,jsonb)', 'execute') then raise exception 'Service lookup open to users'; end if;
  if has_table_privilege('authenticated', 'public.khata_ledgers', 'insert') or has_table_privilege('authenticated', 'public.khata_ledgers', 'update')
    or has_table_privilege('authenticated', 'public.khata_heads', 'update') then raise exception 'Direct khata writes'; end if;
  if has_table_privilege('anon', 'public.khata_ledgers', 'select') then raise exception 'Anonymous khata reads'; end if;
  if has_table_privilege('authenticated', 'private.khata_link_claims', 'select') or has_table_privilege('authenticated', 'private.khata_link_claims', 'insert')
    or has_function_privilege('authenticated', 'private.claim_khata_links(uuid,jsonb,jsonb)', 'execute') then raise exception 'Link claims open to users'; end if;
end $$;

set local role authenticated;
-- Merchant A creates a khata with one pay link, then saves again; a stale save is refused.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000009a1', true);
do $$
declare v bigint; refused boolean := false;
  k jsonb := '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTAAAAAA","token":"tokenA"}],"paymentEvents":[]}';
begin
  select version into v from public.save_khata(null, k);
  if v <> 1 then raise exception 'First save should be version 1'; end if;
  select version into v from public.save_khata(1, k);
  if v <> 2 then raise exception 'Second save should be version 2'; end if;
  begin perform public.save_khata(1, k); exception when sqlstate '40001' then refused := true; end;
  if not refused then raise exception 'Stale save was accepted'; end if;
  if (select version from public.khata_heads) <> 2 then raise exception 'Head row did not follow the save'; end if;
end $$;

-- Merchant B sees nothing of A, and B's first save can't overwrite A.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000009b2', true);
do $$
declare v bigint;
begin
  if exists (select 1 from public.khata_ledgers) or exists (select 1 from public.khata_heads) then raise exception 'Merchant B can read merchant A'; end if;
  select version into v from public.save_khata(null, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}');
  if v <> 1 or (select count(*) from public.khata_ledgers) <> 1 then raise exception 'Merchant B should see only its own khata'; end if;
end $$;

-- Merchant B can't save merchant A's pay link, by reference or by token; the refused save changes nothing. B's own
-- new link is saved and claimed.
do $$
declare refused int := 0; v bigint;
begin
  begin perform public.save_khata(1, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTAAAAAA","token":"tokenB"}],"paymentEvents":[]}'); exception when sqlstate '23505' then refused := refused + 1; end;
  begin perform public.save_khata(1, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTBBBBBB","token":"tokenA"}],"paymentEvents":[]}'); exception when sqlstate '23505' then refused := refused + 1; end;
  if refused <> 2 then raise exception 'Merchant B saved a pay link of merchant A'; end if;
  if (select version from public.khata_ledgers) <> 1 then raise exception 'A refused save changed the khata'; end if;
  select version into v from public.save_khata(1, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTBBBBBB","token":"tokenB"}],"paymentEvents":[]}');
  if v <> 2 then raise exception 'Merchant B could not save its own pay link'; end if;
end $$;

-- The service role finds A's khata by reference and by token, and saves it with the version check.
reset role;
set local role service_role;
do $$
declare m uuid; v bigint; refused boolean := false;
begin
  select merchant_id, version into m, v from public.khata_service_find('KHTESTAAAAAA', null);
  if v <> 2 then raise exception 'Reference lookup failed'; end if;
  if (select count(*) from public.khata_service_find(null, 'tokenA')) <> 1 then raise exception 'Token lookup failed'; end if;
  if (select count(*) from public.khata_service_find('KHNOTHERE000', null)) <> 0 then raise exception 'Unknown reference matched'; end if;
  if (select count(*) from public.khata_service_find('KHTESTBBBBBB', null)) <> 1 or (select count(*) from public.khata_service_find(null, 'tokenB')) <> 1 then raise exception 'Merchant B link lookup failed'; end if;
  perform public.khata_service_save(m, 2, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTAAAAAA","token":"tokenA"}],"paymentEvents":[]}');
  begin perform public.khata_service_save(m, 2, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}'); exception when sqlstate '40001' then refused := true; end;
  if not refused then raise exception 'Stale service save was accepted'; end if;
end $$;

-- A link two khatas held before the migration is disputed: lookups return both (so it is never routed), the holders
-- keep saving, and once the owner settles it only that khata is found.
reset role;
do $$
declare b uuid := (select merchant_id from public.khata_ledgers where owner_id = '00000000-0000-4000-8000-0000000009b2');
begin
  update public.khata_ledgers set khata = jsonb_set(khata, '{paymentRequests}', (khata->'paymentRequests') || '[{"referenceId":"KHTESTDDDDDD","token":"tokenD"}]'::jsonb);
  insert into private.khata_link_claims(kind, value, merchant_id) values ('reference', 'KHTESTDDDDDD', null), ('token', 'tokenD', null);
  if (select count(*) from public.khata_service_find('KHTESTDDDDDD', null)) <> 2 then raise exception 'A disputed link should return both khatas'; end if;
  perform private.write_khata(null, b, (select version from public.khata_ledgers where merchant_id = b), (select khata from public.khata_ledgers where merchant_id = b));
  update private.khata_link_claims set merchant_id = b where value in ('KHTESTDDDDDD', 'tokenD');
  if (select merchant_id from public.khata_service_find('KHTESTDDDDDD', null)) <> b or (select count(*) from public.khata_service_find(null, 'tokenD')) <> 1 then raise exception 'A settled link should find only its khata'; end if;
end $$;
rollback;
