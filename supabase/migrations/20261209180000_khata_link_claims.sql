-- One pay link, one khata (QA audit, 9 December 2026). Apply only with the owner's explicit go-ahead, after
-- 20261209140000_khata_server.sql.
-- Before this, any signed-in session (anonymous guests included) could save a khata holding another merchant's link
-- reference or token; both are visible to anyone with the pay link. With two khatas holding one reference, the webhook
-- found neither and answered "unrouted", so the real merchant's payment never arrived and the provider never retried.
-- Now the first khata to save a reference or token claims it. A save that adds a link another khata holds is refused
-- (23505) as a whole, and lookups follow the claim.
begin;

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

commit;

-- Settling a disputed link by hand (owner only, in the SQL editor), once you know which merchant really made it:
--   update private.khata_link_claims set merchant_id = '<merchant uuid>' where kind = 'reference' and value = '<reference>';
--   update private.khata_link_claims set merchant_id = '<merchant uuid>' where kind = 'token' and value = '<token>';
-- The other khata keeps its copy of the link but is no longer found by it.
