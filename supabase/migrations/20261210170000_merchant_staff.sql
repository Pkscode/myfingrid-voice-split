-- Staff on a shop (plan B3, 10 December 2026). Apply only with the owner's explicit go-ahead, after
-- 20261210150000_merchant_accounts.sql.
-- The owner invites a person by email. That person signs in with Clerk using that address (the server reads the
-- account's verified addresses from Clerk, never from the browser) and chooses to join. Staff record entries and queue
-- payouts; they never approve payouts or change the business, vendor bank details or AutoPay. The server enforces
-- those limits on every save (public/khata/khata-rules.js) and approves payouts for owners only (/api/khata).
-- Every function here takes the verified Clerk user id from the server and is callable by the service role only.
begin;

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

commit;
