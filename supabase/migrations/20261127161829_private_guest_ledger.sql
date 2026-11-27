-- Only a browser's authenticated anonymous user can access its own snapshot.
create table public.guest_ledgers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  version bigint not null check (version > 0),
  ledger jsonb not null check (
    jsonb_typeof(ledger) = 'object' and ledger->>'schema' = '1'
    and jsonb_typeof(ledger->'expenses') = 'array'
    and jsonb_typeof(ledger->'groups') = 'array'
    and jsonb_typeof(ledger->'applied') = 'array'
    and octet_length(ledger::text) <= 1000000
  ),
  updated_at timestamptz not null default now()
);
alter table public.guest_ledgers enable row level security;
revoke all on public.guest_ledgers from anon;
grant select, insert, update on public.guest_ledgers to authenticated;
create policy own_ledger_select on public.guest_ledgers for select to authenticated
  using ((select auth.uid()) = user_id);
create policy own_ledger_insert on public.guest_ledgers for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy own_ledger_update on public.guest_ledgers for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.save_guest_ledger(expected_version bigint, new_ledger jsonb)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare next_version bigint;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if expected_version is null then
    insert into public.guest_ledgers(user_id, version, ledger)
    values (auth.uid(), 1, new_ledger)
    on conflict (user_id) do nothing returning version into next_version;
  else
    update public.guest_ledgers set ledger = new_ledger, version = version + 1, updated_at = now()
    where user_id = auth.uid() and version = expected_version returning version into next_version;
  end if;
  if next_version is null then raise exception 'Cloud ledger changed; reload before retrying' using errcode = '40001'; end if;
  return next_version;
end;
$$;
revoke all on function public.save_guest_ledger(bigint, jsonb) from public, anon;
grant execute on function public.save_guest_ledger(bigint, jsonb) to authenticated;
