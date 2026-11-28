begin;
-- Accept both clients during rollout. Ownership policies and CAS RPC stay intact.
alter table public.guest_ledgers drop constraint guest_ledgers_ledger_check;
alter table public.guest_ledgers add constraint guest_ledgers_ledger_check check (
  jsonb_typeof(ledger) = 'object' and ledger->>'schema' in ('1','2')
  and jsonb_typeof(ledger->'expenses') = 'array'
  and jsonb_typeof(ledger->'groups') = 'array'
  and jsonb_typeof(ledger->'applied') = 'array'
  and octet_length(ledger::text) <= 1000000
);
commit;
