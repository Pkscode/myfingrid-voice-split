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
