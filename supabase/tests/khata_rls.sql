-- Admin SQL check for the server-backed khata (Phase 9): two fictional merchants can't see or change each other's
-- khata, stale saves are refused, and only the service role can look a khata up by pay link. Everything rolls back.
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
  perform public.khata_service_save(m, 2, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[{"referenceId":"KHTESTAAAAAA","token":"tokenA"}],"paymentEvents":[]}');
  begin perform public.khata_service_save(m, 2, '{"schema":1,"parties":[],"entries":[],"paymentRequests":[],"paymentEvents":[]}'); exception when sqlstate '40001' then refused := true; end;
  if not refused then raise exception 'Stale service save was accepted'; end if;
end $$;
rollback;
