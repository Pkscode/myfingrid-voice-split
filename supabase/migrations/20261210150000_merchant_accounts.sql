-- Business khatas owned by a Voice Split profile (plan B1′, 10 December 2026). Apply only with the owner's explicit
-- go-ahead, after 20261209180000_khata_link_claims.sql and 20261210120000_profiles.sql.
-- Clerk is the sign-in provider, so a signed-in merchant is not a Supabase auth user. Their khata is read and written
-- only by /api/khata on the server, with the service role, after it verifies the Clerk session token; the browser
-- never touches these rows. Anonymous guest khatas keep working exactly as before. The server also checks every save
-- against the stored khata (public/khata/khata-rules.js) before the compare-and-swap write here.
begin;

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

commit;
