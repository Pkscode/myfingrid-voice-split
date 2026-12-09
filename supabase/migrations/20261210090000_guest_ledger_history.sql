-- Tamper-evident Personal history (owner request, 9 December 2026). A guest ledger's optional `chain` array may only
-- grow: the blocks already in the cloud copy must stay, unchanged and in order, at the start of the new chain.
-- A trigger rather than a check in save_guest_ledger, because the own-row policy also allows a direct UPDATE.
-- Ledgers without a chain are unaffected. jsonb values are compared as stored; hashes are never recomputed here.
-- Refusals use SQLSTATE VSH01, which the browser reports as a backup conflict to review (never an overwrite).
create function private.guest_history_append_only()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  old_chain jsonb := old.ledger -> 'chain';
  new_chain jsonb := new.ledger -> 'chain';
  kept jsonb;
begin
  if old_chain is null or jsonb_typeof(old_chain) <> 'array' or jsonb_array_length(old_chain) = 0 then return new; end if;
  if new_chain is null or jsonb_typeof(new_chain) <> 'array' or jsonb_array_length(new_chain) < jsonb_array_length(old_chain) then
    raise exception 'Ledger history can only be extended' using errcode = 'VSH01';
  end if;
  select coalesce(jsonb_agg(block order by position), '[]'::jsonb) into kept
  from jsonb_array_elements(new_chain) with ordinality as blocks(block, position)
  where position <= jsonb_array_length(old_chain);
  if kept <> old_chain then raise exception 'Ledger history can only be extended' using errcode = 'VSH01'; end if;
  return new;
end;
$$;
revoke all on function private.guest_history_append_only() from public, anon, authenticated;

create trigger guest_ledger_history_append_only
  before update of ledger on public.guest_ledgers
  for each row execute function private.guest_history_append_only();
