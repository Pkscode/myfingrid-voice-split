-- Server-backed Business khata (engineering plan Phase 9). Apply only with the owner's explicit go-ahead.
-- shortcut: one validated JSON snapshot per merchant, written by compare-and-swap; the shared khata-domain.js checks
-- it on every save, load and webhook. Move to the relational tables of plan section 5.6 when staff accounts or
-- heavy multi-device writing arrive.
-- One merchant per signed-in owner (anonymous guest sessions for the demo). Owners read only their own row; nobody
-- writes the table directly. Only the service role (webhook and demo handlers) can look a khata up by a payment link.
begin;

create table public.khata_ledgers (
  merchant_id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  version bigint not null check (version > 0),
  khata jsonb not null check (
    jsonb_typeof(khata) = 'object' and khata->>'schema' = '1'
    and jsonb_typeof(khata->'parties') = 'array'
    and jsonb_typeof(khata->'entries') = 'array'
    and jsonb_typeof(khata->'paymentRequests') = 'array'
    and jsonb_typeof(khata->'paymentEvents') = 'array'
    and octet_length(khata::text) <= 2000000
  ),
  updated_at timestamptz not null default now()
);
-- Pay links are found by reference (webhooks) or by token (the phone checkout page).
create index khata_ledgers_payment_requests on public.khata_ledgers using gin ((khata->'paymentRequests') jsonb_path_ops);

-- Realtime carries only this small row, so a large khata never travels over the socket; the browser re-reads.
create table public.khata_heads (
  merchant_id uuid primary key references public.khata_ledgers(merchant_id) on delete cascade,
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  version bigint not null check (version > 0),
  updated_at timestamptz not null default now()
);

alter table public.khata_ledgers enable row level security;
alter table public.khata_heads enable row level security;
revoke all on public.khata_ledgers, public.khata_heads from public, anon, authenticated;
grant select on public.khata_ledgers, public.khata_heads to authenticated;
create policy own_khata_select on public.khata_ledgers for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy own_head_select on public.khata_heads for select to authenticated
  using ((select auth.uid()) = owner_id);

-- Shared by both save paths: compare-and-swap on the version, then move the head row.
create function private.write_khata(target_owner uuid, target_merchant uuid, expected_version bigint, new_khata jsonb)
returns table (merchant_id uuid, version bigint) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare saved_merchant uuid; saved_version bigint;
begin
  if target_owner is null and expected_version is null then raise exception 'A new khata needs its owner' using errcode = '22023'; end if;
  if expected_version is null then
    insert into public.khata_ledgers(owner_id, version, khata) values (target_owner, 1, new_khata)
    on conflict (owner_id) do nothing
    returning khata_ledgers.merchant_id, khata_ledgers.version into saved_merchant, saved_version;
  else
    update public.khata_ledgers k set khata = new_khata, version = k.version + 1, updated_at = pg_catalog.now()
    where k.version = expected_version
      and (target_owner is null or k.owner_id = target_owner)
      and (target_merchant is null or k.merchant_id = target_merchant)
    returning k.merchant_id, k.version into saved_merchant, saved_version;
  end if;
  if saved_version is null then raise exception 'Khata changed; reload before retrying' using errcode = '40001'; end if;
  insert into public.khata_heads(merchant_id, owner_id, version)
  select saved_merchant, k.owner_id, saved_version from public.khata_ledgers k where k.merchant_id = saved_merchant
  on conflict on constraint khata_heads_pkey do update set version = excluded.version, updated_at = pg_catalog.now();
  return query select saved_merchant, saved_version;
end;
$$;
revoke all on function private.write_khata(uuid, uuid, bigint, jsonb) from public, anon, authenticated;

-- The owner's save. Expected version null creates the khata; otherwise the version must match.
create function public.save_khata(expected_version bigint, new_khata jsonb)
returns table (merchant_id uuid, version bigint) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  return query select * from private.write_khata(auth.uid(), null, expected_version, new_khata);
end;
$$;
revoke all on function public.save_khata(bigint, jsonb) from public, anon;
grant execute on function public.save_khata(bigint, jsonb) to authenticated;

-- Service role only: find the khata holding a pay link (by reference or by token), and save it back by merchant.
create function public.khata_service_find(reference text, link_token text)
returns table (merchant_id uuid, version bigint, khata jsonb) language sql stable security definer set search_path = '' as $$
  select k.merchant_id, k.version, k.khata from public.khata_ledgers k
  where (reference is not null and (k.khata->'paymentRequests') @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('referenceId', reference)))
     or (link_token is not null and (k.khata->'paymentRequests') @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('token', link_token)))
  limit 2;
$$;
revoke all on function public.khata_service_find(text, text) from public, anon, authenticated;
grant execute on function public.khata_service_find(text, text) to service_role;

create function public.khata_service_save(target_merchant uuid, expected_version bigint, new_khata jsonb)
returns table (merchant_id uuid, version bigint) language sql security definer set search_path = '' as $$
  select * from private.write_khata(null, target_merchant, expected_version, new_khata);
$$;
revoke all on function public.khata_service_save(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.khata_service_save(uuid, bigint, jsonb) to service_role;

alter publication supabase_realtime add table public.khata_heads;

commit;
