begin;
-- Phase 2 (smart split): a ledger moves to schema 3 on its first non-equal split.
-- Accept schemas 1, 2 and 3 so older clients keep working. Ownership policies and the CAS RPC stay intact.
-- Not applied by the pull request: applying it to the live project needs the owner's go-ahead.
alter table public.guest_ledgers drop constraint guest_ledgers_ledger_check;
alter table public.guest_ledgers add constraint guest_ledgers_ledger_check check (
  jsonb_typeof(ledger) = 'object' and ledger->>'schema' in ('1','2','3')
  and jsonb_typeof(ledger->'expenses') = 'array'
  and jsonb_typeof(ledger->'groups') = 'array'
  and jsonb_typeof(ledger->'applied') = 'array'
  and octet_length(ledger::text) <= 1000000
);
commit;
