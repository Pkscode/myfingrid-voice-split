-- Voice Split: catch up on the earlier migrations (27 November to 9 December 2026) before 1-apply-migrations.sql.
-- Each one runs only if what it creates is missing, in order, all in one transaction: if anything fails, nothing is
-- applied. The bodies are the files in supabase/migrations, unchanged. Left out on purpose:
-- 20261209160000_demo_day_ai_quota (optional; raises the shared AI caps to 30 a minute and 1,000 a day).
-- How: Supabase dashboard, SQL Editor, New query, paste this whole file, Run. The result lists what it applied.
-- Then run 1-apply-migrations.sql and 2-check-migrations.sql. Contains no keys or personal data.
begin;
drop table if exists pg_temp.catch_up_applied;
create temp table catch_up_applied (step int, migration text);

do $catchup$
begin
  -- ==============================================================================================================
  -- supabase/migrations/20261127161829_private_guest_ledger.sql
  -- ==============================================================================================================
  if to_regclass('public.guest_ledgers') is null then
    execute $mig$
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
$mig$;
    insert into pg_temp.catch_up_applied values (1, '20261127161829_private_guest_ledger');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261127162402_guest_ledger_constraints.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('public.guest_ledgers') and conname = 'guest_ledger_required_keys') then
    execute $mig$
alter table public.guest_ledgers add constraint guest_ledger_required_keys
  check (ledger ?& array['schema','groups','expenses','applied','revision']);
alter table public.guest_ledgers add constraint guest_ledger_safe_version
  check (version <= 9007199254740991);
$mig$;
    insert into pg_temp.catch_up_applied values (2, '20261127162402_guest_ledger_constraints');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261127163844_limit_guest_privileges.sql
  -- ==============================================================================================================
  if has_table_privilege('authenticated', 'public.guest_ledgers', 'delete') then
    execute $mig$
revoke all on public.guest_ledgers from authenticated;
grant select, insert, update on public.guest_ledgers to authenticated;
$mig$;
    insert into pg_temp.catch_up_applied values (3, '20261127163844_limit_guest_privileges');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261128170000_guest_ledger_membership_version.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('public.guest_ledgers')
    and conname = 'guest_ledgers_ledger_check' and pg_get_constraintdef(oid) like '%''2''%') then
    execute $mig$
-- Accept both clients during rollout. Ownership policies and CAS RPC stay intact.
alter table public.guest_ledgers drop constraint guest_ledgers_ledger_check;
alter table public.guest_ledgers add constraint guest_ledgers_ledger_check check (
  jsonb_typeof(ledger) = 'object' and ledger->>'schema' in ('1','2')
  and jsonb_typeof(ledger->'expenses') = 'array'
  and jsonb_typeof(ledger->'groups') = 'array'
  and jsonb_typeof(ledger->'applied') = 'array'
  and octet_length(ledger::text) <= 1000000
);
$mig$;
    insert into pg_temp.catch_up_applied values (4, '20261128170000_guest_ledger_membership_version');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261129152814_voice_ai_usage.sql
  -- ==============================================================================================================
  if to_regclass('private.voice_ai_usage') is null then
    execute $mig$
-- Only quota counters are stored: never transcripts, member lists, audio or model output.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create table private.voice_ai_usage (
  scope text not null,
  window_start timestamptz not null,
  calls integer not null check (calls >= 0),
  primary key (scope, window_start)
);
alter table private.voice_ai_usage enable row level security;
revoke all on private.voice_ai_usage from public, anon, authenticated;
create or replace function private.reserve_voice_ai_usage()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  who uuid := auth.uid();
  stamp timestamptz := pg_catalog.now();
  minute_stamp timestamptz := pg_catalog.date_trunc('minute', stamp);
  day_stamp timestamptz := pg_catalog.date_trunc('day', stamp at time zone 'UTC') at time zone 'UTC';
  scope_name text;
  window_value timestamptz;
  limit_value integer;
  updated integer;
begin
  if who is null then raise exception 'Guest authentication required' using errcode = '42501'; end if;
  -- One lock serializes the global/user reservations; any failure rolls back all counters.
  perform pg_catalog.pg_advisory_xact_lock(753921604);
  delete from private.voice_ai_usage where window_start < stamp - interval '7 days';
  for scope_name, window_value, limit_value in
    select * from (values
      ('global-day',day_stamp,100),('global-minute',minute_stamp,20),
      ('guest-day:'||who::text,day_stamp,30),('guest-minute:'||who::text,minute_stamp,6)
    ) as quotas(scope, starts, maximum)
  loop
    insert into private.voice_ai_usage(scope,window_start,calls) values(scope_name,window_value,1)
    on conflict (scope,window_start) do update set calls=voice_ai_usage.calls+1
      where voice_ai_usage.calls < limit_value returning calls into updated;
    if not found then raise exception 'AI usage allowance reached' using errcode = 'P0001'; end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.reserve_voice_ai_usage() from public, anon;
grant execute on function private.reserve_voice_ai_usage() to authenticated;
-- Public wrapper has no table privileges and delegates only the authenticated reservation.
create or replace function public.reserve_voice_ai_usage()
returns boolean language sql security invoker set search_path = '' as $$
  select private.reserve_voice_ai_usage();
$$;
revoke all on function public.reserve_voice_ai_usage() from public, anon;
grant execute on function public.reserve_voice_ai_usage() to authenticated;
$mig$;
    insert into pg_temp.catch_up_applied values (5, '20261129152814_voice_ai_usage');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261209120000_guest_ledger_schema_3.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('public.guest_ledgers')
    and conname = 'guest_ledgers_ledger_check' and pg_get_constraintdef(oid) like '%''3''%') then
    execute $mig$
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
$mig$;
    insert into pg_temp.catch_up_applied values (6, '20261209120000_guest_ledger_schema_3');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261209140000_khata_server.sql
  -- ==============================================================================================================
  if to_regclass('public.khata_ledgers') is null then
    execute $mig$
-- Server-backed Business khata (engineering plan Phase 9). Apply only with the owner's explicit go-ahead.
-- shortcut: one validated JSON snapshot per merchant, written by compare-and-swap; the shared khata-domain.js checks
-- it on every save, load and webhook. Move to the relational tables of plan section 5.6 when staff accounts or
-- heavy multi-device writing arrive.
-- One merchant per signed-in owner (anonymous guest sessions for the demo). Owners read only their own row; nobody
-- writes the table directly. Only the service role (webhook and demo handlers) can look a khata up by a payment link.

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

$mig$;
    insert into pg_temp.catch_up_applied values (7, '20261209140000_khata_server');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261209180000_khata_link_claims.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'claim_khata_links') then
    execute $mig$
-- One pay link, one khata (QA audit, 9 December 2026). Apply only with the owner's explicit go-ahead, after
-- 20261209140000_khata_server.sql.
-- Before this, any signed-in session (anonymous guests included) could save a khata holding another merchant's link
-- reference or token; both are visible to anyone with the pay link. With two khatas holding one reference, the webhook
-- found neither and answered "unrouted", so the real merchant's payment never arrived and the provider never retried.
-- Now the first khata to save a reference or token claims it. A save that adds a link another khata holds is refused
-- (23505) as a whole, and lookups follow the claim.

create table private.khata_link_claims (
  kind text not null check (kind in ('reference', 'token')),
  value text not null check (char_length(value) between 1 and 200),
  -- Null marks a disputed link: two or more khatas already held it before this migration. Nobody owns it, lookups
  -- return every holder (so the webhook refuses it), and nobody new can add it. The owner settles it by hand, below.
  merchant_id uuid references public.khata_ledgers(merchant_id) on delete cascade,
  claimed_at timestamptz not null default now(),
  primary key (kind, value)
);
create index khata_link_claims_merchant on private.khata_link_claims (merchant_id);
alter table private.khata_link_claims enable row level security;
revoke all on private.khata_link_claims from public, anon, authenticated;

-- Every pay-link reference and token in a khata. Missing, non-text and over-long values are skipped; the shared
-- khata-domain.js refuses those khatas anyway, and the old JSON lookup still finds them.
create function private.khata_link_keys(k jsonb)
returns table (link_kind text, link_value text) language sql immutable set search_path = '' as $$
  select distinct x.kind, x.value from (
    select 'reference' as kind, r->>'referenceId' as value
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(k->'paymentRequests') = 'array' then k->'paymentRequests' else '[]'::jsonb end) r
    union all
    select 'token', r->>'token'
    from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(k->'paymentRequests') = 'array' then k->'paymentRequests' else '[]'::jsonb end) r
  ) x
  where x.value is not null and pg_catalog.char_length(x.value) between 1 and 200;
$$;
revoke all on function private.khata_link_keys(jsonb) from public, anon, authenticated;

-- Claims the links in a save. Free links are claimed for this khata. A link the save adds must then be this khata's,
-- or the whole save is refused. A link the khata already held is carried over as it is, even a disputed one, so its
-- holder can keep saving everything else. The check is a second statement on purpose: under read committed it sees a
-- claim another save committed while this one waited on the primary key.
create function private.claim_khata_links(owner_merchant uuid, old_khata jsonb, new_khata jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare taken text;
begin
  insert into private.khata_link_claims(kind, value, merchant_id)
  select n.link_kind, n.link_value, owner_merchant from private.khata_link_keys(new_khata) n
  on conflict (kind, value) do nothing;
  select n.link_kind into taken
  from private.khata_link_keys(new_khata) n
  join private.khata_link_claims c on c.kind = n.link_kind and c.value = n.link_value
  where c.merchant_id is distinct from owner_merchant
    and not exists (select 1 from private.khata_link_keys(old_khata) o where o.link_kind = n.link_kind and o.link_value = n.link_value)
  limit 1;
  if taken is not null then raise exception 'This pay link belongs to another khata' using errcode = '23505'; end if;
end;
$$;
revoke all on function private.claim_khata_links(uuid, jsonb, jsonb) from public, anon, authenticated;

-- Links already saved: one holder claims its link; a link two or more khatas hold is marked disputed.
insert into private.khata_link_claims(kind, value, merchant_id)
select x.link_kind, x.link_value,
  case when pg_catalog.count(distinct k.merchant_id) = 1 then (pg_catalog.array_agg(distinct k.merchant_id))[1] end
from public.khata_ledgers k cross join lateral private.khata_link_keys(k.khata) x
group by x.link_kind, x.link_value;

-- Both save paths (the owner's save_khata and the service role's khata_service_save) go through here, so both claim.
-- Same as 20261209140000 apart from reading the khata it replaces and claiming the links; privileges are kept.
create or replace function private.write_khata(target_owner uuid, target_merchant uuid, expected_version bigint, new_khata jsonb)
returns table (merchant_id uuid, version bigint) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare saved_merchant uuid; saved_version bigint; old_khata jsonb;
begin
  if target_owner is null and expected_version is null then raise exception 'A new khata needs its owner' using errcode = '22023'; end if;
  if expected_version is null then
    insert into public.khata_ledgers(owner_id, version, khata) values (target_owner, 1, new_khata)
    on conflict (owner_id) do nothing
    returning khata_ledgers.merchant_id, khata_ledgers.version into saved_merchant, saved_version;
  else
    -- The khata this save replaces, locked, to tell the links it adds from the ones it carries over.
    select k.khata into old_khata from public.khata_ledgers k
    where k.version = expected_version
      and (target_owner is null or k.owner_id = target_owner)
      and (target_merchant is null or k.merchant_id = target_merchant)
    for update;
    update public.khata_ledgers k set khata = new_khata, version = k.version + 1, updated_at = pg_catalog.now()
    where k.version = expected_version
      and (target_owner is null or k.owner_id = target_owner)
      and (target_merchant is null or k.merchant_id = target_merchant)
    returning k.merchant_id, k.version into saved_merchant, saved_version;
  end if;
  if saved_version is null then raise exception 'Khata changed; reload before retrying' using errcode = '40001'; end if;
  perform private.claim_khata_links(saved_merchant, old_khata, new_khata);
  insert into public.khata_heads(merchant_id, owner_id, version)
  select saved_merchant, k.owner_id, saved_version from public.khata_ledgers k where k.merchant_id = saved_merchant
  on conflict on constraint khata_heads_pkey do update set version = excluded.version, updated_at = pg_catalog.now();
  return query select saved_merchant, saved_version;
end;
$$;

-- A link claimed by one khata is found only there. A disputed link returns every holder, so the server refuses it
-- (two rows) instead of guessing; an unclaimed one (an over-long value) is found the old way. Privileges are kept.
create or replace function public.khata_service_find(reference text, link_token text)
returns table (merchant_id uuid, version bigint, khata jsonb) language sql stable security definer set search_path = '' as $$
  select k.merchant_id, k.version, k.khata from public.khata_ledgers k
  where ((reference is not null and (k.khata->'paymentRequests') @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('referenceId', reference)))
      or (link_token is not null and (k.khata->'paymentRequests') @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('token', link_token))))
    and not exists (
      select 1 from private.khata_link_claims c
      where c.merchant_id is not null and c.merchant_id <> k.merchant_id
        and ((reference is not null and c.kind = 'reference' and c.value = reference)
          or (link_token is not null and c.kind = 'token' and c.value = link_token)))
  limit 2;
$$;


-- Settling a disputed link by hand (owner only, in the SQL editor), once you know which merchant really made it:
--   update private.khata_link_claims set merchant_id = '<merchant uuid>' where kind = 'reference' and value = '<reference>';
--   update private.khata_link_claims set merchant_id = '<merchant uuid>' where kind = 'token' and value = '<token>';
-- The other khata keeps its copy of the link but is no longer found by it.
$mig$;
    insert into pg_temp.catch_up_applied values (8, '20261209180000_khata_link_claims');
  end if;
end $catchup$;

commit;
select coalesce(string_agg(migration, ', ' order by step), 'Nothing: every earlier migration was already there') as applied
from pg_temp.catch_up_applied;
