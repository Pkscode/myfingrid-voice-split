alter table public.guest_ledgers add constraint guest_ledger_required_keys
  check (ledger ?& array['schema','groups','expenses','applied','revision']);
alter table public.guest_ledgers add constraint guest_ledger_safe_version
  check (version <= 9007199254740991);
