-- Admin SQL check for the profile_upi migration: the encrypted UPI ID is stored whole or not at all, lands only on the
-- caller's own profile, can be cleared, and is out of reach of the browser roles. Fictional ids and bytes only.
-- Everything rolls back.
begin;
set local role service_role;
do $$
declare mine uuid; theirs uuid; row record; refused boolean;
begin
  select id into mine from public.profile_upi_get('user_FictionalU1');
  select id into theirs from public.profile_upi_get('user_FictionalU2');
  perform 1 from public.profile_upi_set('user_FictionalU1', mine, 'ZmljdGlvbmFsIGNpcGhlcnRleHQ=', 'AAAAAAAAAAAAAAAA', 1::smallint);
  select * into row from public.profile_upi_get('user_FictionalU1');
  if row.upi_ciphertext <> 'ZmljdGlvbmFsIGNpcGhlcnRleHQ=' or row.upi_key_version <> 1 then raise exception 'The ciphertext was not stored'; end if;
  -- Someone else's profile id never matches this Clerk user, so nothing is written.
  if exists (select 1 from public.profile_upi_set('user_FictionalU1', theirs, 'b3RoZXI=', 'BBBBBBBBBBBBBBBB', 1::smallint)) then raise exception 'Wrote with another profile id'; end if;
  if (select upi_ciphertext from public.profiles where id = theirs) is not null then raise exception 'Another profile changed'; end if;
  -- Partial values are refused by the table.
  refused := false;
  begin update public.profiles set upi_iv = null where id = mine; exception when check_violation then refused := true; end;
  if not refused then raise exception 'A partial UPI value was stored'; end if;
  perform public.profile_upi_clear('user_FictionalU1');
  select * into row from public.profile_upi_get('user_FictionalU1');
  if row.upi_ciphertext is not null or row.upi_iv is not null or row.upi_key_version is not null then raise exception 'Clear left data behind'; end if;
end $$;
reset role;
set local role authenticated;
do $$
declare refused boolean := false;
begin
  begin perform public.profile_upi_get('user_FictionalU1'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'authenticated could read UPI ciphertext'; end if;
end $$;
reset role;
rollback;
