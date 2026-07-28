-- 040 — Direct Customer Ordering: transactional ordering-link configuration.
--
-- Saving an ordering link together with its delivery-zone associations must be
-- atomic (no partial saves, no lost prior state on failure). Supabase JS cannot
-- span a transaction across calls, so create/update run inside SECURITY DEFINER
-- functions whose body is a single transaction. Every referenced delivery zone
-- must exist and be active; duplicate zone ids are rejected. Any violation rolls
-- the whole operation back.
--
-- Additive and idempotent. Does NOT modify migrations 031–039.

-- Shared validation: raise on duplicate or invalid/inactive zones.
create or replace function public._assert_valid_link_zones(p_zone_ids uuid[])
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_zone_ids is null or array_length(p_zone_ids, 1) is null then
    return;
  end if;

  if (select count(*) from unnest(p_zone_ids)) <>
     (select count(distinct z) from unnest(p_zone_ids) z) then
    raise exception 'Duplicate delivery zone ids supplied';
  end if;

  if exists (
    select 1 from unnest(p_zone_ids) z
    where not exists (select 1 from public.delivery_zones d where d.id = z and d.status = 'active')
  ) then
    raise exception 'One or more delivery zones are invalid or inactive';
  end if;
end;
$$;

-- create_ordering_link_config(link jsonb, zone_ids uuid[]) → new link id.
create or replace function public.create_ordering_link_config(p_link jsonb, p_zone_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_link_id uuid;
begin
  perform public._assert_valid_link_zones(p_zone_ids);

  insert into public.direct_order_links
    (name, token, slug, status, location, service_date_from, service_date_to,
     retail_price_list_id, ordering_cutoff, expires_at, daily_order_limit,
     total_order_limit, created_by)
  values (
    p_link->>'name',
    p_link->>'token',
    nullif(p_link->>'slug',''),
    coalesce(nullif(p_link->>'status',''), 'inactive'),
    p_link->>'location',
    (p_link->>'service_date_from')::date,
    (p_link->>'service_date_to')::date,
    (p_link->>'retail_price_list_id')::uuid,
    (p_link->>'ordering_cutoff')::timestamptz,
    (p_link->>'expires_at')::timestamptz,
    (p_link->>'daily_order_limit')::int,
    (p_link->>'total_order_limit')::int,
    (p_link->>'created_by')::uuid
  )
  returning id into v_link_id;

  if p_zone_ids is not null and array_length(p_zone_ids, 1) is not null then
    insert into public.direct_order_link_zones (direct_order_link_id, delivery_zone_id)
    select v_link_id, z from unnest(p_zone_ids) z;
  end if;

  return v_link_id;
end;
$$;

-- update_ordering_link_config(link_id, link jsonb, zone_ids uuid[]).
-- Fields present in `link` (non-null) are updated; when zone_ids is non-null the
-- zone set is fully replaced. Atomic: on any error the prior state is unchanged.
create or replace function public.update_ordering_link_config(
  p_link_id uuid, p_link jsonb, p_zone_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not exists (select 1 from public.direct_order_links where id = p_link_id) then
    raise exception 'Ordering link % not found', p_link_id;
  end if;

  perform public._assert_valid_link_zones(p_zone_ids);

  update public.direct_order_links l set
    name                 = coalesce(p_link->>'name', l.name),
    location             = coalesce(p_link->>'location', l.location),
    service_date_from    = coalesce((p_link->>'service_date_from')::date, l.service_date_from),
    service_date_to      = coalesce((p_link->>'service_date_to')::date, l.service_date_to),
    retail_price_list_id  = coalesce((p_link->>'retail_price_list_id')::uuid, l.retail_price_list_id),
    ordering_cutoff      = coalesce((p_link->>'ordering_cutoff')::timestamptz, l.ordering_cutoff),
    expires_at           = coalesce((p_link->>'expires_at')::timestamptz, l.expires_at),
    daily_order_limit    = coalesce((p_link->>'daily_order_limit')::int, l.daily_order_limit),
    total_order_limit    = coalesce((p_link->>'total_order_limit')::int, l.total_order_limit),
    updated_at           = now(),
    updated_by           = coalesce((p_link->>'updated_by')::uuid, l.updated_by)
  where l.id = p_link_id;

  if p_zone_ids is not null then
    delete from public.direct_order_link_zones where direct_order_link_id = p_link_id;
    if array_length(p_zone_ids, 1) is not null then
      insert into public.direct_order_link_zones (direct_order_link_id, delivery_zone_id)
      select p_link_id, z from unnest(p_zone_ids) z;
    end if;
  end if;
end;
$$;

comment on function public.create_ordering_link_config(jsonb, uuid[]) is
  'Atomically create an ordering link + its delivery-zone associations. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';
comment on function public.update_ordering_link_config(uuid, jsonb, uuid[]) is
  'Atomically update an ordering link + replace its delivery-zone associations. '
  'Rolls back (prior state intact) on any invalid/duplicate zone. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';

-- Lock execution to the server-side service role only.
revoke all on function public._assert_valid_link_zones(uuid[]) from public;
revoke all on function public.create_ordering_link_config(jsonb, uuid[]) from public;
revoke all on function public.update_ordering_link_config(uuid, jsonb, uuid[]) from public;
grant execute on function public.create_ordering_link_config(jsonb, uuid[]) to service_role;
grant execute on function public.update_ordering_link_config(uuid, jsonb, uuid[]) to service_role;
