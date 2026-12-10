-- Admin SQL check for the profiles migration: one profile per Clerk user, stable ids, unique handles ignoring case,
-- and no access from the browser roles. Fictional ids only. Everything rolls back.
begin;
set local role service_role;
do $$
declare first_id uuid; again_id uuid; taken boolean; row record;
begin
  select id into first_id from public.profile_for_clerk('user_FictionalA1');
  select id into again_id from public.profile_for_clerk('user_FictionalA1');
  if first_id is null or first_id <> again_id then raise exception 'Find-or-create made a second profile'; end if;
  select * into row from public.profile_update('user_FictionalA1', 'Asha Iyer', 'Asha_I');
  if row.handle <> 'asha_i' or row.display_name <> 'Asha Iyer' or row.id <> first_id then raise exception 'Update did not keep the id or lowercase the handle'; end if;
  -- Null keeps the current value.
  select * into row from public.profile_update('user_FictionalA1', null, null);
  if row.handle <> 'asha_i' or row.display_name <> 'Asha Iyer' then raise exception 'Null changed a field'; end if;
  -- Another person can't take the handle in any case; a new user is created by the update itself.
  taken := false;
  begin perform public.profile_update('user_FictionalB2', null, 'ASHA_I');
  exception when unique_violation then taken := true; end;
  if not taken then raise exception 'A taken handle was saved'; end if;
  taken := false;
  begin perform public.profile_update('user_FictionalB2', null, '9876543210');
  exception when check_violation then taken := true; end;
  if not taken then raise exception 'An all-digit handle was saved'; end if;
  select * into row from public.profile_update('user_FictionalB2', 'Kabir Das', 'kabir');
  if row.handle <> 'kabir' then raise exception 'A free handle was refused'; end if;
  if (select count(*) from public.profiles where clerk_user_id like 'user_Fictional%') <> 2 then raise exception 'Unexpected profile count'; end if;
end $$;
reset role;

-- The browser roles can't read profiles or call the functions.
set local role authenticated;
do $$
declare refused boolean := false;
begin
  begin perform 1 from public.profiles limit 1; exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'authenticated could read profiles'; end if;
  refused := false;
  begin perform public.profile_for_clerk('user_FictionalC3'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'authenticated could call profile_for_clerk'; end if;
end $$;
reset role;
set local role anon;
do $$
declare refused boolean := false;
begin
  begin perform public.profile_update('user_FictionalC3', 'X', 'xyz'); exception when insufficient_privilege then refused := true; end;
  if not refused then raise exception 'anon could call profile_update'; end if;
end $$;
rollback;
