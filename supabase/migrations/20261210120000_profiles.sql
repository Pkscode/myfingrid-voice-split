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
