-- 039 — Direct Customer Ordering: ordering-link configuration.
--
-- Adds the association fields a managed public link needs (Activity 5, Section
-- G): the retail price list it prices against, an ordering cutoff, and the set
-- of delivery zones it offers. Additive and idempotent. Does NOT modify
-- migrations 031–037.

alter table direct_order_links
  add column if not exists retail_price_list_id uuid references retail_price_lists(id),
  add column if not exists ordering_cutoff       timestamptz;

-- Link ↔ delivery-zone association (a link may offer several zones).
create table if not exists direct_order_link_zones (
  id                   uuid primary key default gen_random_uuid(),
  direct_order_link_id uuid not null references direct_order_links(id) on delete cascade,
  delivery_zone_id     uuid not null references delivery_zones(id),
  created_at           timestamptz not null default now(),
  unique (direct_order_link_id, delivery_zone_id)
);

create index if not exists idx_direct_order_link_zones_link
  on direct_order_link_zones (direct_order_link_id);

-- RLS: same service-role-only posture as the other direct-ordering tables
-- (migration 036), with an explicit service_role grant.
alter table direct_order_link_zones enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'direct_order_link_zones'
      and policyname = 'Service role manages direct ordering'
  ) then
    create policy "Service role manages direct ordering" on public.direct_order_link_zones
      for all
      using (auth.role() = 'service_role')
      with check (auth.role() = 'service_role');
  end if;
end $$;

grant select, insert, update, delete on public.direct_order_link_zones to service_role;
