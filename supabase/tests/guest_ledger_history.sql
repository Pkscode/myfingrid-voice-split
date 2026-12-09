-- Admin SQL check for the guest_ledger_history migration: a guest ledger's history may grow but never be rewritten,
-- shortened or dropped, through the save function or a direct UPDATE. Ledgers without history are unaffected.
-- Fictional data only. Everything rolls back.
begin;
insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000007a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000007b2', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000007a1', true);
do $$
declare
  v bigint; refused boolean;
  base jsonb := '{"schema":1,"revision":1,"groups":[],"expenses":[],"applied":[]}';
  one jsonb := '[{"i":0,"hash":"aa"}]';
  two jsonb := '[{"i":0,"hash":"aa"},{"i":1,"hash":"bb"}]';
begin
  v := public.save_guest_ledger(null, base || jsonb_build_object('chain', one));
  -- Extending is allowed.
  v := public.save_guest_ledger(v, base || jsonb_build_object('chain', two));
  -- Rewriting an existing block is refused.
  refused := false;
  begin perform public.save_guest_ledger(v, base || jsonb_build_object('chain', '[{"i":0,"hash":"aa"},{"i":1,"hash":"cc"}]'::jsonb));
  exception when sqlstate 'VSH01' then refused := true; end;
  if not refused then raise exception 'A rewritten block was saved'; end if;
  -- Removing blocks, or the whole chain, is refused.
  refused := false;
  begin perform public.save_guest_ledger(v, base || jsonb_build_object('chain', one));
  exception when sqlstate 'VSH01' then refused := true; end;
  if not refused then raise exception 'A shortened chain was saved'; end if;
  refused := false;
  begin perform public.save_guest_ledger(v, base);
  exception when sqlstate 'VSH01' then refused := true; end;
  if not refused then raise exception 'A dropped chain was saved'; end if;
  -- A direct UPDATE that rewrites history is refused too.
  refused := false;
  begin update public.guest_ledgers set ledger = base || jsonb_build_object('chain', '[]'::jsonb), version = version + 1
    where user_id = auth.uid();
  exception when sqlstate 'VSH01' then refused := true; end;
  if not refused then raise exception 'A direct rewrite was saved'; end if;
  -- Blocks stored with keys in another order are still the same blocks (jsonb compares values).
  v := public.save_guest_ledger(v, base || jsonb_build_object('chain', '[{"hash":"aa","i":0},{"hash":"bb","i":1},{"i":2,"hash":"dd"}]'::jsonb));
end $$;

-- A ledger without history saves exactly as before.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000007b2', true);
do $$
declare v bigint; base jsonb := '{"schema":1,"revision":1,"groups":[],"expenses":[],"applied":[]}';
begin
  v := public.save_guest_ledger(null, base);
  v := public.save_guest_ledger(v, base || '{"revision":2}');
  -- Its first history is accepted.
  v := public.save_guest_ledger(v, base || '{"revision":3,"chain":[{"i":0,"hash":"ee"}]}');
end $$;
rollback;
