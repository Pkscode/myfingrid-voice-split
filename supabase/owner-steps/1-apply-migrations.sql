-- Voice Split: apply the 10 December 2026 migrations (PRs #23, #25, #26, #31, #33), in order, as one transaction.
-- Each one runs only if what it creates is missing, so running this file again changes nothing. The bodies are the
-- files in supabase/migrations, unchanged. If anything fails, nothing is applied.
-- How: Supabase dashboard, SQL Editor, New query, paste this whole file, Run. Run 0-catch-up-migrations.sql first.
-- The result lists what it applied. Then run 2-check-migrations.sql. Contains no keys or personal data.
begin;
drop table if exists pg_temp.migrations_applied;
create temp table migrations_applied (step int, migration text);

do $apply$
declare missing text[] := '{}';
begin
  if to_regclass('public.guest_ledgers') is null then missing := missing || 'public.guest_ledgers (the 20261127… guest ledger migrations)'::text; end if;
  if to_regclass('public.khata_ledgers') is null or to_regclass('public.khata_heads') is null or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'write_khata') then
    missing := missing || 'the server khata (20261209140000_khata_server.sql)'::text;
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'claim_khata_links') then
    missing := missing || 'pay-link claims (20261209180000_khata_link_claims.sql)'::text;
  end if;
  if cardinality(missing) > 0 then
    raise exception 'Run 0-catch-up-migrations.sql first, then this file again. Missing: %', array_to_string(missing, '; ');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261210090000_guest_ledger_history.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_trigger where tgname = 'guest_ledger_history_append_only') then
    execute $mig$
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
$mig$;
    insert into pg_temp.migrations_applied values (1, '20261210090000_guest_ledger_history');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261210120000_profiles.sql
  -- ==============================================================================================================
  if to_regclass('public.profiles') is null then
    execute $mig$
-- Voice Split profiles (owner request, 9 December 2026). Clerk is the only sign-up, sign-in and session provider. The
-- server (lib/profile-endpoint.js) verifies the Clerk session token, then calls these functions with the service role.
-- A profile is found or created by the verified Clerk user id only: never by username, email, phone or UPI ID. Its
-- uuid is the stable link for every record. Handles are chosen by the person, lowercase, and unique ignoring case.
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null unique check (clerk_user_id ~ '^user_[A-Za-z0-9]{1,64}$'),
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  handle text check (handle is null or (handle ~ '^[a-z0-9_]{3,20}$' and handle !~ '^[0-9]+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_handle_unique on public.profiles (lower(handle)) where handle is not null;

-- No browser access at all: only the server, with the service role, reads or writes profiles.
alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, authenticated;

create function public.profile_for_clerk(clerk_user text)
returns table (id uuid, handle text, display_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  insert into public.profiles (clerk_user_id) values (clerk_user) on conflict (clerk_user_id) do nothing;
  return query select p.id, p.handle, p.display_name from public.profiles p where p.clerk_user_id = clerk_user;
end $$;

-- Sets the fields given (null keeps the current value). A handle someone else has fails with 23505 (unique_violation).
create function public.profile_update(clerk_user text, new_display_name text, new_handle text)
returns table (id uuid, handle text, display_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  insert into public.profiles (clerk_user_id) values (clerk_user) on conflict (clerk_user_id) do nothing;
  update public.profiles p
    set display_name = coalesce(new_display_name, p.display_name), handle = coalesce(lower(new_handle), p.handle), updated_at = now()
    where p.clerk_user_id = clerk_user;
  return query select p.id, p.handle, p.display_name from public.profiles p where p.clerk_user_id = clerk_user;
end $$;

revoke all on function public.profile_for_clerk(text) from public, anon, authenticated;
revoke all on function public.profile_update(text, text, text) from public, anon, authenticated;
grant execute on function public.profile_for_clerk(text) to service_role;
grant execute on function public.profile_update(text, text, text) to service_role;
$mig$;
    insert into pg_temp.migrations_applied values (2, '20261210120000_profiles');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261210130000_profile_upi.sql
  -- ==============================================================================================================
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'profile_upi_get') then
    execute $mig$
-- Optional UPI ID on a Voice Split profile (owner request, 9 December 2026). The server encrypts it with AES-256-GCM
-- (lib/upi-crypto.js, key UPI_ENCRYPTION_KEY) before calling these functions, so the database only ever holds
-- ciphertext, its nonce and the key version. Only the service role can call them, always for the verified Clerk user,
-- so every read, change and removal is checked against the account that owns it. Nothing here starts a payment or
-- marks an expense as settled.
alter table public.profiles
  add column upi_ciphertext text,
  add column upi_iv text,
  add column upi_key_version smallint,
  add column upi_updated_at timestamptz,
  add constraint profiles_upi_complete check (num_nulls(upi_ciphertext, upi_iv, upi_key_version) in (0, 3)),
  add constraint profiles_upi_size check (upi_ciphertext is null or (char_length(upi_ciphertext) <= 600 and char_length(upi_iv) = 16 and upi_key_version > 0));

create function public.profile_upi_get(clerk_user text)
returns table (id uuid, upi_ciphertext text, upi_iv text, upi_key_version smallint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  insert into public.profiles (clerk_user_id) values (clerk_user) on conflict (clerk_user_id) do nothing;
  return query select p.id, p.upi_ciphertext, p.upi_iv, p.upi_key_version from public.profiles p where p.clerk_user_id = clerk_user;
end $$;

-- The ciphertext is bound to the profile id, so the update must land on that same profile.
create function public.profile_upi_set(clerk_user text, expected_profile uuid, ciphertext text, iv text, key_version smallint)
returns table (id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query update public.profiles p
    set upi_ciphertext = ciphertext, upi_iv = iv, upi_key_version = key_version, upi_updated_at = now(), updated_at = now()
    where p.clerk_user_id = clerk_user and p.id = expected_profile
    returning p.id;
end $$;

create function public.profile_upi_clear(clerk_user text)
returns void
language sql security definer set search_path = '' as $$
  update public.profiles
    set upi_ciphertext = null, upi_iv = null, upi_key_version = null, upi_updated_at = now(), updated_at = now()
    where clerk_user_id = clerk_user;
$$;

revoke all on function public.profile_upi_get(text) from public, anon, authenticated;
revoke all on function public.profile_upi_set(text, uuid, text, text, smallint) from public, anon, authenticated;
revoke all on function public.profile_upi_clear(text) from public, anon, authenticated;
grant execute on function public.profile_upi_get(text) to service_role;
grant execute on function public.profile_upi_set(text, uuid, text, text, smallint) to service_role;
grant execute on function public.profile_upi_clear(text) to service_role;
$mig$;
    insert into pg_temp.migrations_applied values (3, '20261210130000_profile_upi');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261210150000_merchant_accounts.sql
  -- ==============================================================================================================
  if to_regclass('public.merchant_members') is null then
    execute $mig$
-- Business khatas owned by a Voice Split profile (plan B1′, 10 December 2026). Apply only with the owner's explicit
-- go-ahead, after 20261209180000_khata_link_claims.sql and 20261210120000_profiles.sql.
-- Clerk is the sign-in provider, so a signed-in merchant is not a Supabase auth user. Their khata is read and written
-- only by /api/khata on the server, with the service role, after it verifies the Clerk session token; the browser
-- never touches these rows. Anonymous guest khatas keep working exactly as before. The server also checks every save
-- against the stored khata (public/khata/khata-rules.js) before the compare-and-swap write here.

-- A profile-owned khata has no guest owner. Guest policies and save_khata match owner_id = auth.uid(), so a null
-- owner is never visible to, or writable by, any guest. Webhooks and pay links find it by merchant as before.
alter table public.khata_ledgers alter column owner_id drop not null;
alter table public.khata_heads alter column owner_id drop not null;

create table public.merchant_members (
  merchant_id uuid not null references public.khata_ledgers(merchant_id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  joined_at timestamptz not null default now(),
  primary key (merchant_id, profile_id),
  -- shortcut: one shop per person; lift it when someone needs two.
  constraint merchant_members_one_shop unique (profile_id)
);
create unique index merchant_members_one_owner on public.merchant_members (merchant_id) where role = 'owner';
alter table public.merchant_members enable row level security;
revoke all on table public.merchant_members from public, anon, authenticated;

-- The profile for a verified Clerk user id, created if new, locked so one person's shop setup runs one at a time.
create function private.merchant_profile(clerk_user text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid;
begin
  insert into public.profiles (clerk_user_id) values (clerk_user) on conflict (clerk_user_id) do nothing;
  select p.id into me from public.profiles p where p.clerk_user_id = clerk_user for update;
  return me;
end $$;
revoke all on function private.merchant_profile(text) from public, anon, authenticated;

-- The caller's shop, role and version; the khata itself only when asked (a version check stays small).
create function public.merchant_khata_get(clerk_user text, with_khata boolean)
returns table (merchant_id uuid, role text, version bigint, khata jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid;
begin
  insert into public.profiles (clerk_user_id) values (clerk_user) on conflict (clerk_user_id) do nothing;
  select p.id into me from public.profiles p where p.clerk_user_id = clerk_user;
  return query select m.merchant_id, m.role, k.version, case when with_khata then k.khata end
    from public.merchant_members m join public.khata_ledgers k on k.merchant_id = m.merchant_id
    where m.profile_id = me;
end $$;

-- A new shop from a khata the server built (the fictional demo or an empty one). 23505 when the person has one.
create function public.merchant_khata_create(clerk_user text, new_khata jsonb)
returns table (merchant_id uuid, version bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := private.merchant_profile(clerk_user); created uuid;
begin
  if exists (select 1 from public.merchant_members m where m.profile_id = me) then
    raise exception 'This account already has a shop' using errcode = '23505';
  end if;
  insert into public.khata_ledgers (owner_id, version, khata) values (null, 1, new_khata)
  returning khata_ledgers.merchant_id into created;
  perform private.claim_khata_links(created, '{}'::jsonb, new_khata);
  insert into public.khata_heads (merchant_id, owner_id, version) values (created, null, 1);
  insert into public.merchant_members (merchant_id, profile_id, role) values (created, me, 'owner');
  return query select created, 1::bigint;
end $$;

-- Moves this device's guest khata onto the account. The server has verified the guest session token itself; the
-- guest must be anonymous and own a khata. The merchant id stays, so pay links and their claims keep working.
create function public.merchant_khata_adopt(clerk_user text, guest uuid)
returns table (merchant_id uuid, version bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := private.merchant_profile(clerk_user); moved uuid; moved_version bigint;
begin
  if not exists (select 1 from auth.users u where u.id = guest and u.is_anonymous) then
    raise exception 'Only a guest khata can be moved' using errcode = '42501';
  end if;
  if exists (select 1 from public.merchant_members m where m.profile_id = me) then
    raise exception 'This account already has a shop' using errcode = '23505';
  end if;
  update public.khata_ledgers k set owner_id = null, updated_at = pg_catalog.now() where k.owner_id = guest
  returning k.merchant_id, k.version into moved, moved_version;
  if moved is null then raise exception 'No guest khata to move' using errcode = 'P0002'; end if;
  update public.khata_heads h set owner_id = null where h.merchant_id = moved;
  insert into public.merchant_members (merchant_id, profile_id, role) values (moved, me, 'owner');
  return query select moved, moved_version;
end $$;

-- Saves the caller's shop by compare-and-swap (40001 when it changed). The server has already checked the change.
create function public.merchant_khata_save(clerk_user text, expected_version bigint, new_khata jsonb)
returns table (merchant_id uuid, version bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare target uuid;
begin
  if expected_version is null then raise exception 'A save needs the version it replaces' using errcode = '22023'; end if;
  select m.merchant_id into target from public.merchant_members m join public.profiles p on p.id = m.profile_id
  where p.clerk_user_id = clerk_user;
  if target is null then raise exception 'This account has no shop' using errcode = '42501'; end if;
  return query select * from private.write_khata(null, target, expected_version, new_khata);
end $$;

revoke all on function public.merchant_khata_get(text, boolean) from public, anon, authenticated;
revoke all on function public.merchant_khata_create(text, jsonb) from public, anon, authenticated;
revoke all on function public.merchant_khata_adopt(text, uuid) from public, anon, authenticated;
revoke all on function public.merchant_khata_save(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.merchant_khata_get(text, boolean) to service_role;
grant execute on function public.merchant_khata_create(text, jsonb) to service_role;
grant execute on function public.merchant_khata_adopt(text, uuid) to service_role;
grant execute on function public.merchant_khata_save(text, bigint, jsonb) to service_role;

$mig$;
    insert into pg_temp.migrations_applied values (4, '20261210150000_merchant_accounts');
  end if;

  -- ==============================================================================================================
  -- supabase/migrations/20261210170000_merchant_staff.sql
  -- ==============================================================================================================
  if to_regclass('public.merchant_invites') is null then
    execute $mig$
-- Staff on a shop (plan B3, 10 December 2026). Apply only with the owner's explicit go-ahead, after
-- 20261210150000_merchant_accounts.sql.
-- The owner invites a person by email. That person signs in with Clerk using that address (the server reads the
-- account's verified addresses from Clerk, never from the browser) and chooses to join. Staff record entries and queue
-- payouts; they never approve payouts or change the business, vendor bank details or AutoPay. The server enforces
-- those limits on every save (public/khata/khata-rules.js) and approves payouts for owners only (/api/khata).
-- Every function here takes the verified Clerk user id from the server and is callable by the service role only.

create table public.merchant_invites (
  merchant_id uuid not null references public.khata_ledgers(merchant_id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 3 and 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  invited_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (merchant_id, email)
);
create index merchant_invites_email on public.merchant_invites (email);
alter table public.merchant_invites enable row level security;
revoke all on table public.merchant_invites from public, anon, authenticated;

-- The shop the caller owns, locked, or 42501.
create function private.merchant_owned(clerk_user text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  select m.merchant_id into target from public.merchant_members m join public.profiles p on p.id = m.profile_id
    where p.clerk_user_id = clerk_user and m.role = 'owner' for update of m;
  if target is null then raise exception 'Only the shop owner can do that' using errcode = '42501'; end if;
  return target;
end $$;
revoke all on function private.merchant_owned(text) from public, anon, authenticated;

-- The caller's team: every member, and for the owner also the open invitations. Nothing for a non-member.
create function public.merchant_team(clerk_user text)
returns table (kind text, member_id uuid, display_name text, handle text, role text, email text, since timestamptz, is_me boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid; target uuid; my_role text;
begin
  select p.id, m.merchant_id, m.role into me, target, my_role from public.profiles p
    join public.merchant_members m on m.profile_id = p.id where p.clerk_user_id = clerk_user;
  if target is null then return; end if;
  return query select 'member', m.profile_id, p.display_name, p.handle, m.role, null::text, m.joined_at, m.profile_id = me
    from public.merchant_members m join public.profiles p on p.id = m.profile_id
    where m.merchant_id = target order by m.role = 'staff', m.joined_at;
  if my_role = 'owner' then
    return query select 'invite', null::uuid, null::text, null::text, 'staff', i.email, i.created_at, false
      from public.merchant_invites i where i.merchant_id = target order by i.created_at;
  end if;
end $$;

-- Owner only. Asking twice is the same invitation; at most 10 are open at a time (54000).
create function public.merchant_invite(clerk_user text, invitee text)
returns void language plpgsql security definer set search_path = '' as $$
declare target uuid := private.merchant_owned(clerk_user); me uuid;
begin
  select p.id into me from public.profiles p where p.clerk_user_id = clerk_user;
  if not exists (select 1 from public.merchant_invites i where i.merchant_id = target and i.email = lower(invitee))
    and (select count(*) from public.merchant_invites i where i.merchant_id = target) >= 10 then
    raise exception 'Too many open invitations' using errcode = '54000';
  end if;
  insert into public.merchant_invites (merchant_id, email, invited_by) values (target, lower(invitee), me)
    on conflict (merchant_id, email) do nothing;
end $$;

create function public.merchant_invite_revoke(clerk_user text, invitee text)
returns void language plpgsql security definer set search_path = '' as $$
declare target uuid := private.merchant_owned(clerk_user);
begin
  delete from public.merchant_invites i where i.merchant_id = target and i.email = lower(invitee);
end $$;

-- Owner only; the owner can't be removed. P0002 when that person is not staff here.
create function public.merchant_member_remove(clerk_user text, member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare target uuid := private.merchant_owned(clerk_user);
begin
  delete from public.merchant_members m where m.merchant_id = target and m.profile_id = member and m.role = 'staff';
  if not found then raise exception 'No such staff member' using errcode = 'P0002'; end if;
end $$;

-- Invitations for the caller's verified email addresses, which the server read from Clerk. Shop name only.
create function public.merchant_invites_for(clerk_user text, emails text[])
returns table (merchant_id uuid, shop_name text)
language sql security definer set search_path = '' stable as $$
  select distinct on (i.merchant_id) i.merchant_id, k.khata->'merchant'->>'name'
    from public.merchant_invites i join public.khata_ledgers k on k.merchant_id = i.merchant_id
    where i.email = any (select lower(e) from unnest(emails) e)
      and not exists (select 1 from public.merchant_members m join public.profiles p on p.id = m.profile_id
        where p.clerk_user_id = clerk_user and m.merchant_id = i.merchant_id)
    order by i.merchant_id, i.created_at;
$$;

-- Joins as staff with an invitation for one of the caller's verified addresses, which it then uses up.
-- 23505 when the person already belongs to a shop; P0002 when there is no such invitation.
create function public.merchant_join(clerk_user text, target uuid, emails text[])
returns table (merchant_id uuid, role text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := private.merchant_profile(clerk_user);
begin
  if exists (select 1 from public.merchant_members m where m.profile_id = me) then
    raise exception 'This account already has a shop' using errcode = '23505';
  end if;
  perform 1 from public.merchant_invites i where i.merchant_id = target and i.email = any (select lower(e) from unnest(emails) e) for update;
  if not found then raise exception 'No such invitation' using errcode = 'P0002'; end if;
  delete from public.merchant_invites i where i.merchant_id = target and i.email = any (select lower(e) from unnest(emails) e);
  insert into public.merchant_members (merchant_id, profile_id, role) values (target, me, 'staff');
  return query select target, 'staff'::text;
end $$;

-- Staff leave on their own; an owner can't (42501).
create function public.merchant_leave(clerk_user text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.merchant_members m using public.profiles p
    where p.id = m.profile_id and p.clerk_user_id = clerk_user and m.role = 'staff';
  if not found then raise exception 'Only staff can leave a shop' using errcode = '42501'; end if;
end $$;

revoke all on function public.merchant_team(text) from public, anon, authenticated;
revoke all on function public.merchant_invite(text, text) from public, anon, authenticated;
revoke all on function public.merchant_invite_revoke(text, text) from public, anon, authenticated;
revoke all on function public.merchant_member_remove(text, uuid) from public, anon, authenticated;
revoke all on function public.merchant_invites_for(text, text[]) from public, anon, authenticated;
revoke all on function public.merchant_join(text, uuid, text[]) from public, anon, authenticated;
revoke all on function public.merchant_leave(text) from public, anon, authenticated;
grant execute on function public.merchant_team(text) to service_role;
grant execute on function public.merchant_invite(text, text) to service_role;
grant execute on function public.merchant_invite_revoke(text, text) to service_role;
grant execute on function public.merchant_member_remove(text, uuid) to service_role;
grant execute on function public.merchant_invites_for(text, text[]) to service_role;
grant execute on function public.merchant_join(text, uuid, text[]) to service_role;
grant execute on function public.merchant_leave(text) to service_role;

$mig$;
    insert into pg_temp.migrations_applied values (5, '20261210170000_merchant_staff');
  end if;
end $apply$;

commit;
select coalesce(string_agg(migration, ', ' order by step), 'Nothing to do: all five were already applied') as applied
from pg_temp.migrations_applied;
