-- 046 — Direct Customer Ordering: packaging manifest, pickup/delivery dispatch,
-- drivers/vehicles and dispatch batches (Activity 8B).
--
-- Additive and idempotent. Does NOT modify migrations 031–045. It EXTENDS the
-- existing one-per-order direct_order_deliveries record with packaging and
-- dispatch state, adds minimal driver/vehicle master tables and a dispatch-batch
-- grouping, and provides trusted transactional functions for every multi-record
-- transition. No separate production system is introduced: released operational
-- records (order_batch / order_line / order_protein_lines from migration 043/045)
-- remain the quantity source of truth; this migration only tracks fulfilment.
--
-- Security posture mirrors 043/045: every function is SECURITY DEFINER with a
-- pinned search_path; EXECUTE is revoked from PUBLIC/anon/authenticated and
-- granted only to service_role. Row locks + idempotency guards prevent duplicate
-- dispatch, conflicting batch membership and duplicate history. Dispatch NEVER
-- changes payment_status / amount_paid — payment and fulfilment stay separate.
-- Mirrored byte-identically under sql/ + supabase/migrations/.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Minimal driver + vehicle master tables (no fleet management)
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.direct_drivers (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  mobile            text,
  mobile_normalized text,
  active            boolean not null default true,
  staff_user_id     uuid,        -- optional user_profiles.id (staff reference)
  notes             text,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz,
  updated_by        uuid
);
create index if not exists idx_direct_drivers_active on public.direct_drivers (active);

create table if not exists public.direct_vehicles (
  id                  uuid primary key default gen_random_uuid(),
  registration_number text not null,
  description         text,
  active              boolean not null default true,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz,
  updated_by          uuid
);
create unique index if not exists idx_direct_vehicles_registration
  on public.direct_vehicles (lower(registration_number));

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Dispatch batches + membership
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.dispatch_batches (
  id                   uuid primary key default gen_random_uuid(),
  batch_reference      text not null,        -- DDB-YYYYMMDD-NNN (generated)
  service_date         date not null,
  delivery_zone_id     uuid references public.delivery_zones(id),
  route_label          text,
  assigned_driver_id   uuid references public.direct_drivers(id),
  assigned_vehicle_id  uuid references public.direct_vehicles(id),
  status               text not null default 'draft',
  -- allowed: 'draft' | 'ready' | 'dispatched' | 'completed' | 'cancelled'
  planned_dispatch_time timestamptz,
  actual_dispatch_time  timestamptz,
  notes                text,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz,
  updated_by           uuid,
  constraint dispatch_batches_status_check
    check (status in ('draft', 'ready', 'dispatched', 'completed', 'cancelled'))
);
create unique index if not exists idx_dispatch_batches_reference
  on public.dispatch_batches (batch_reference);
create index if not exists idx_dispatch_batches_service_date
  on public.dispatch_batches (service_date, status);

create table if not exists public.dispatch_batch_orders (
  id                       uuid primary key default gen_random_uuid(),
  dispatch_batch_id        uuid not null references public.dispatch_batches(id) on delete cascade,
  direct_order_id          uuid not null references public.direct_orders(id) on delete cascade,
  direct_order_delivery_id uuid not null references public.direct_order_deliveries(id) on delete cascade,
  is_active                boolean not null default true,
  added_at                 timestamptz not null default now(),
  added_by                 uuid,
  removed_at               timestamptz,
  removed_by               uuid
);
-- One order appears at most once per batch.
create unique index if not exists idx_dbo_batch_order
  on public.dispatch_batch_orders (dispatch_batch_id, direct_order_id);
-- A single delivery can belong to at most ONE ACTIVE batch (conflict guard).
create unique index if not exists idx_dbo_active_delivery
  on public.dispatch_batch_orders (direct_order_delivery_id) where is_active;
create index if not exists idx_dbo_delivery on public.dispatch_batch_orders (direct_order_delivery_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Extend the one-per-order delivery record with packaging + dispatch state
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.direct_order_deliveries
  add column if not exists packaging_status          text not null default 'pending',
  add column if not exists preparation_started_at    timestamptz,
  add column if not exists preparation_started_by    uuid,
  add column if not exists packed_at                 timestamptz,
  add column if not exists packed_by                 uuid,
  add column if not exists verified_at               timestamptz,
  add column if not exists verified_by               uuid,
  add column if not exists packaging_notes           text,
  add column if not exists package_count             integer,
  add column if not exists packaging_override_by      uuid,
  add column if not exists packaging_override_reason  text,
  add column if not exists assigned_driver_id        uuid references public.direct_drivers(id),
  add column if not exists assigned_vehicle_id       uuid references public.direct_vehicles(id),
  add column if not exists dispatch_batch_id         uuid references public.dispatch_batches(id),
  add column if not exists delivery_zone_snapshot    text,
  add column if not exists planned_dispatch_time     timestamptz,
  add column if not exists delivery_note             text,
  add column if not exists recipient_confirmation    boolean,
  add column if not exists delivery_exception_reason text,
  add column if not exists ready_for_pickup_at       timestamptz,
  add column if not exists collected_at              timestamptz,
  add column if not exists collected_recipient       text,
  add column if not exists collection_notes          text;

-- Packaging state machine values.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'direct_order_deliveries_packaging_status_check'
      and conrelid = 'public.direct_order_deliveries'::regclass
  ) then
    alter table public.direct_order_deliveries
      add constraint direct_order_deliveries_packaging_status_check
      check (packaging_status in (
        'pending', 'in_preparation', 'packed', 'verified',
        'ready_for_dispatch', 'handed_over'
      ));
  end if;
end $$;

-- Widen dispatch_status to the union of delivery + pickup states (additive; the
-- original 034 set stays valid, new states appended). Per-method validity is
-- enforced by the status machine (lib/direct-dispatch-status.ts + the RPCs).
do $$
begin
  alter table public.direct_order_deliveries
    drop constraint if exists direct_order_deliveries_dispatch_status_check;
  alter table public.direct_order_deliveries
    add constraint direct_order_deliveries_dispatch_status_check
    check (dispatch_status in (
      -- delivery lifecycle
      'pending', 'assigned', 'ready_for_dispatch', 'dispatched',
      'in_transit', 'delivered', 'failed', 'delivery_failed', 'returned',
      -- pickup lifecycle
      'preparing', 'ready_for_pickup', 'collected',
      -- shared terminal
      'cancelled'
    ));
end $$;

create index if not exists idx_direct_order_deliveries_batch
  on public.direct_order_deliveries (dispatch_batch_id);
create index if not exists idx_direct_order_deliveries_packaging
  on public.direct_order_deliveries (packaging_status);

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Ensure a delivery record exists for every released direct order
--    (backfill helper: the release path may pre-date the delivery row).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public._ensure_direct_delivery(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id   uuid;
  v_ord  record;
begin
  select id into v_id from public.direct_order_deliveries where direct_order_id = p_order_id;
  if found then
    return v_id;
  end if;

  -- Fallback only: the submission path normally creates the delivery row (with
  -- zone + address). This derives just the essentials from the order header.
  select fulfilment_method, delivery_charge
    into v_ord
    from public.direct_orders
   where id = p_order_id;
  if not found then
    raise exception 'Direct order % not found', p_order_id using errcode = 'no_data_found';
  end if;

  insert into public.direct_order_deliveries (
    direct_order_id, fulfilment_method,
    dispatch_status, packaging_status, delivery_charge_snapshot
  ) values (
    p_order_id, v_ord.fulfilment_method,
    'pending', 'pending', coalesce(v_ord.delivery_charge, 0)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Packaging transition (validated, idempotent, audited)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_packaging_transition(
  p_order_id uuid, p_to text, p_actor uuid,
  p_note text default null, p_package_count integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del      record;
  v_from     text;
  v_allowed  boolean := false;
begin
  perform public._ensure_direct_delivery(p_order_id);
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;

  v_from := v_del.packaging_status;

  -- Idempotent: same state → return unchanged, no duplicate history.
  if v_from = p_to then
    return jsonb_build_object('packaging_status', v_from, 'idempotent', true);
  end if;

  -- Valid forward transitions only.
  v_allowed := (v_from = 'pending'            and p_to = 'in_preparation')
            or (v_from = 'in_preparation'     and p_to = 'packed')
            or (v_from = 'packed'             and p_to = 'verified')
            or (v_from = 'verified'           and p_to = 'ready_for_dispatch')
            or (v_from = 'ready_for_dispatch' and p_to = 'handed_over');
  if not v_allowed then
    raise exception 'Invalid packaging transition % -> %', v_from, p_to
      using errcode = 'check_violation';
  end if;

  update public.direct_order_deliveries set
    packaging_status       = p_to,
    packaging_notes        = coalesce(p_note, packaging_notes),
    package_count          = coalesce(p_package_count, package_count),
    preparation_started_at = case when p_to = 'in_preparation' then now() else preparation_started_at end,
    preparation_started_by = case when p_to = 'in_preparation' then p_actor else preparation_started_by end,
    packed_at              = case when p_to = 'packed'   then now()   else packed_at end,
    packed_by              = case when p_to = 'packed'   then p_actor else packed_by end,
    verified_at            = case when p_to = 'verified' then now()   else verified_at end,
    verified_by            = case when p_to = 'verified' then p_actor else verified_by end,
    updated_at             = now(),
    updated_by             = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', 'pkg:'||v_from, 'pkg:'||p_to, 'Packaging transition', p_note, p_actor);

  return jsonb_build_object('packaging_status', p_to, 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. Delivery driver/vehicle assignment (idempotent)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_assign_delivery(
  p_order_id uuid, p_driver_id uuid, p_vehicle_id uuid, p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del record;
begin
  perform public._ensure_direct_delivery(p_order_id);
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;

  if v_del.fulfilment_method <> 'delivery' then
    raise exception 'Only delivery orders can be assigned a driver' using errcode = 'check_violation';
  end if;
  if v_del.dispatch_status in ('dispatched', 'in_transit', 'delivered', 'delivery_failed', 'failed', 'returned', 'cancelled') then
    raise exception 'Order can no longer be reassigned from status %', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;

  -- Idempotent: identical assignment → return current, no duplicate history.
  if v_del.assigned_driver_id is not distinct from p_driver_id
     and v_del.assigned_vehicle_id is not distinct from p_vehicle_id
     and v_del.dispatch_status = 'assigned' then
    return jsonb_build_object('dispatch_status', v_del.dispatch_status,
      'assigned_driver_id', p_driver_id, 'idempotent', true);
  end if;

  update public.direct_order_deliveries set
    assigned_driver_id  = p_driver_id,
    assigned_vehicle_id = coalesce(p_vehicle_id, assigned_vehicle_id),
    dispatch_status     = 'assigned',
    updated_at          = now(),
    updated_by          = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'assigned', 'Driver assigned', p_actor);

  return jsonb_build_object('dispatch_status', 'assigned',
    'assigned_driver_id', p_driver_id, 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. Dispatch-batch creation (generates a human reference under a lock)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_create_dispatch_batch(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_date  date := (p->>'service_date')::date;
  v_seq   int;
  v_ref   text;
  v_id    uuid;
begin
  if v_date is null then
    raise exception 'service_date is required' using errcode = 'check_violation';
  end if;
  -- Serialise reference generation for this date.
  perform pg_advisory_xact_lock(hashtext('dispatch_batch:'||v_date::text));
  select count(*) + 1 into v_seq from public.dispatch_batches where service_date = v_date;
  v_ref := 'DDB-' || to_char(v_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0');

  insert into public.dispatch_batches (
    batch_reference, service_date, delivery_zone_id, route_label,
    assigned_driver_id, assigned_vehicle_id, planned_dispatch_time, notes, created_by
  ) values (
    v_ref, v_date,
    nullif(p->>'delivery_zone_id','')::uuid, nullif(p->>'route_label',''),
    nullif(p->>'assigned_driver_id','')::uuid, nullif(p->>'assigned_vehicle_id','')::uuid,
    nullif(p->>'planned_dispatch_time','')::timestamptz, nullif(p->>'notes',''),
    nullif(p->>'created_by','')::uuid
  ) returning id into v_id;

  return jsonb_build_object('id', v_id, 'batch_reference', v_ref, 'status', 'draft');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. Add / remove an order to a dispatch batch
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_add_order_to_batch(
  p_batch_id uuid, p_order_id uuid, p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_batch record;
  v_del   record;
begin
  select * into v_batch from public.dispatch_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Dispatch batch not found' using errcode = 'no_data_found';
  end if;
  if v_batch.status not in ('draft', 'ready') then
    raise exception 'Cannot add orders to a % batch', v_batch.status using errcode = 'check_violation';
  end if;

  perform public._ensure_direct_delivery(p_order_id);
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;

  if v_del.fulfilment_method <> 'delivery' then
    raise exception 'Only delivery orders can join a dispatch batch' using errcode = 'check_violation';
  end if;
  if v_del.dispatch_status in ('dispatched','in_transit','delivered','delivery_failed','failed','returned','cancelled') then
    raise exception 'Order in status % cannot be batched', v_del.dispatch_status using errcode = 'check_violation';
  end if;

  -- Already an active member of THIS batch → idempotent.
  if exists (select 1 from public.dispatch_batch_orders
              where dispatch_batch_id = p_batch_id and direct_order_id = p_order_id and is_active) then
    return jsonb_build_object('batch_id', p_batch_id, 'direct_order_id', p_order_id, 'idempotent', true);
  end if;

  -- The partial unique index idx_dbo_active_delivery rejects a second ACTIVE
  -- membership for the same delivery (conflicting batch) — translate to a
  -- friendly error.
  begin
    insert into public.dispatch_batch_orders
      (dispatch_batch_id, direct_order_id, direct_order_delivery_id, added_by)
    values
      (p_batch_id, p_order_id, v_del.id, p_actor);
  exception when unique_violation then
    raise exception 'Order is already in another active dispatch batch' using errcode = 'unique_violation';
  end;

  update public.direct_order_deliveries set
    dispatch_batch_id   = p_batch_id,
    assigned_driver_id  = coalesce(assigned_driver_id, v_batch.assigned_driver_id),
    assigned_vehicle_id = coalesce(assigned_vehicle_id, v_batch.assigned_vehicle_id),
    dispatch_status     = case when dispatch_status = 'pending' and v_batch.assigned_driver_id is not null
                               then 'assigned' else dispatch_status end,
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, v_del.dispatch_status,
     'Added to dispatch batch', v_batch.batch_reference, p_actor);

  return jsonb_build_object('batch_id', p_batch_id, 'direct_order_id', p_order_id, 'idempotent', false);
end;
$$;

create or replace function public.direct_remove_order_from_batch(
  p_batch_id uuid, p_order_id uuid, p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_batch record;
  v_del   record;
begin
  select * into v_batch from public.dispatch_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Dispatch batch not found' using errcode = 'no_data_found';
  end if;
  if v_batch.status = 'dispatched' or v_batch.status = 'completed' then
    raise exception 'Cannot remove orders after dispatch' using errcode = 'check_violation';
  end if;

  update public.dispatch_batch_orders set
    is_active = false, removed_at = now(), removed_by = p_actor
  where dispatch_batch_id = p_batch_id and direct_order_id = p_order_id and is_active;

  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;
  if found and v_del.dispatch_batch_id = p_batch_id then
    update public.direct_order_deliveries set
      dispatch_batch_id = null, updated_at = now(), updated_by = p_actor
    where id = v_del.id;
  end if;

  return jsonb_build_object('batch_id', p_batch_id, 'direct_order_id', p_order_id, 'removed', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. Dispatch a batch (idempotent, verification-gated with audited override)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_dispatch_batch(
  p_batch_id uuid, p_actor uuid,
  p_override boolean default false, p_override_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_batch     record;
  v_member    record;
  v_count     int := 0;
  v_unverified int;
begin
  select * into v_batch from public.dispatch_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Dispatch batch not found' using errcode = 'no_data_found';
  end if;

  -- Idempotent: already dispatched → return unchanged.
  if v_batch.status in ('dispatched', 'completed') then
    return jsonb_build_object('batch_id', p_batch_id, 'status', v_batch.status,
      'already_dispatched', true,
      'dispatched_count', (select count(*) from public.dispatch_batch_orders
                            where dispatch_batch_id = p_batch_id and is_active));
  end if;
  if v_batch.status = 'cancelled' then
    raise exception 'Cannot dispatch a cancelled batch' using errcode = 'check_violation';
  end if;

  -- Verification gate: every active member must be packaging-verified unless an
  -- authorised override with reason is supplied.
  select count(*) into v_unverified
    from public.dispatch_batch_orders m
    join public.direct_order_deliveries d on d.id = m.direct_order_delivery_id
   where m.dispatch_batch_id = p_batch_id and m.is_active
     and d.packaging_status not in ('verified', 'ready_for_dispatch', 'handed_over');
  if v_unverified > 0 then
    if coalesce(p_override, false) is not true or p_override_reason is null or btrim(p_override_reason) = '' then
      raise exception '% order(s) are not packaging-verified — an authorised override with reason is required', v_unverified
        using errcode = 'check_violation';
    end if;
  end if;

  for v_member in
    select m.direct_order_id, m.direct_order_delivery_id, d.dispatch_status, d.packaging_status
      from public.dispatch_batch_orders m
      join public.direct_order_deliveries d on d.id = m.direct_order_delivery_id
     where m.dispatch_batch_id = p_batch_id and m.is_active
     for update of d
  loop
    if v_member.dispatch_status not in ('dispatched', 'delivered', 'delivery_failed') then
      update public.direct_order_deliveries set
        dispatch_status = 'dispatched',
        dispatched_at   = now(),
        packaging_override_by     = case when v_member.packaging_status not in ('verified','ready_for_dispatch','handed_over')
                                         then p_actor else packaging_override_by end,
        packaging_override_reason = case when v_member.packaging_status not in ('verified','ready_for_dispatch','handed_over')
                                         then p_override_reason else packaging_override_reason end,
        updated_at = now(), updated_by = p_actor
      where id = v_member.direct_order_delivery_id;

      insert into public.direct_order_status_history
        (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
      values
        (v_member.direct_order_id, 'dispatch', v_member.dispatch_status, 'dispatched',
         'Dispatched with batch', v_batch.batch_reference, p_actor);
      v_count := v_count + 1;
    end if;
  end loop;

  update public.dispatch_batches set
    status = 'dispatched', actual_dispatch_time = now(),
    updated_at = now(), updated_by = p_actor
  where id = p_batch_id;

  return jsonb_build_object('batch_id', p_batch_id, 'status', 'dispatched',
    'already_dispatched', false, 'dispatched_count', v_count);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 10. Individual delivery confirmation: delivered / failed (terminal, idempotent)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_mark_delivered(
  p_order_id uuid, p_actor uuid, p_recipient text default null, p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del record;
begin
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;
  if not found then
    raise exception 'Delivery record not found' using errcode = 'no_data_found';
  end if;

  if v_del.dispatch_status = 'delivered' then
    return jsonb_build_object('dispatch_status', 'delivered', 'idempotent', true);
  end if;
  if v_del.dispatch_status not in ('dispatched', 'in_transit') then
    raise exception 'Only a dispatched order can be marked delivered (current: %)', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;

  update public.direct_order_deliveries set
    dispatch_status        = 'delivered',
    delivered_at           = now(),
    recipient_name         = coalesce(p_recipient, recipient_name),
    recipient_confirmation = true,
    delivery_note          = coalesce(p_note, delivery_note),
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'delivered', 'Delivered', p_note, p_actor);

  return jsonb_build_object('dispatch_status', 'delivered', 'idempotent', false);
end;
$$;

create or replace function public.direct_mark_delivery_failed(
  p_order_id uuid, p_actor uuid, p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del record;
begin
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A failure reason is required' using errcode = 'check_violation';
  end if;

  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;
  if not found then
    raise exception 'Delivery record not found' using errcode = 'no_data_found';
  end if;

  if v_del.dispatch_status = 'delivery_failed' then
    return jsonb_build_object('dispatch_status', 'delivery_failed', 'idempotent', true);
  end if;
  if v_del.dispatch_status not in ('dispatched', 'in_transit') then
    raise exception 'Only a dispatched order can be marked failed (current: %)', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;

  update public.direct_order_deliveries set
    dispatch_status           = 'delivery_failed',
    delivery_exception_reason = p_reason,
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'delivery_failed', p_reason, p_actor);

  return jsonb_build_object('dispatch_status', 'delivery_failed', 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 11. Pickup workflow: ready + collected (no driver; payment untouched)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_pickup_ready(p_order_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del record;
begin
  perform public._ensure_direct_delivery(p_order_id);
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;

  if v_del.fulfilment_method <> 'pickup' then
    raise exception 'Only pickup orders use the pickup workflow' using errcode = 'check_violation';
  end if;
  if v_del.dispatch_status = 'ready_for_pickup' then
    return jsonb_build_object('dispatch_status', 'ready_for_pickup', 'idempotent', true);
  end if;
  if v_del.dispatch_status not in ('pending', 'preparing') then
    raise exception 'Cannot mark ready from status %', v_del.dispatch_status using errcode = 'check_violation';
  end if;

  update public.direct_order_deliveries set
    dispatch_status    = 'ready_for_pickup',
    ready_for_pickup_at = now(),
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'ready_for_pickup', 'Ready for pickup', p_actor);

  return jsonb_build_object('dispatch_status', 'ready_for_pickup', 'idempotent', false);
end;
$$;

create or replace function public.direct_pickup_collected(
  p_order_id uuid, p_actor uuid, p_recipient text default null, p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del record;
begin
  select * into v_del from public.direct_order_deliveries
    where direct_order_id = p_order_id for update;
  if not found then
    raise exception 'Delivery record not found' using errcode = 'no_data_found';
  end if;

  if v_del.fulfilment_method <> 'pickup' then
    raise exception 'Only pickup orders can be collected' using errcode = 'check_violation';
  end if;
  if v_del.dispatch_status = 'collected' then
    return jsonb_build_object('dispatch_status', 'collected', 'idempotent', true);
  end if;
  if v_del.dispatch_status <> 'ready_for_pickup' then
    raise exception 'Order must be ready_for_pickup before collection (current: %)', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;

  -- Collection records once. It NEVER changes payment_status (payment ≠ fulfilment).
  update public.direct_order_deliveries set
    dispatch_status     = 'collected',
    collected_at        = now(),
    collected_recipient = coalesce(p_recipient, collected_recipient),
    collection_notes    = coalesce(p_note, collection_notes),
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'collected', 'Collected', p_note, p_actor);

  return jsonb_build_object('dispatch_status', 'collected', 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 12. RLS + grants (service-role-only, mirroring migration 036)
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  t text;
  tables text[] := array[
    'direct_drivers', 'direct_vehicles', 'dispatch_batches', 'dispatch_batch_orders'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security;', t);
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t
        and policyname = 'Service role manages direct ordering'
    ) then
      execute format($f$
        create policy "Service role manages direct ordering" on public.%I
          for all using (auth.role() = 'service_role')
          with check (auth.role() = 'service_role');
      $f$, t);
    end if;
    execute format('grant select, insert, update, delete on public.%I to service_role;', t);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 13. Lock down EXECUTE to service_role only
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  fn text;
  fns text[] := array[
    'public._ensure_direct_delivery(uuid)',
    'public.direct_packaging_transition(uuid, text, uuid, text, integer)',
    'public.direct_assign_delivery(uuid, uuid, uuid, uuid)',
    'public.direct_create_dispatch_batch(jsonb)',
    'public.direct_add_order_to_batch(uuid, uuid, uuid)',
    'public.direct_remove_order_from_batch(uuid, uuid, uuid)',
    'public.direct_dispatch_batch(uuid, uuid, boolean, text)',
    'public.direct_mark_delivered(uuid, uuid, text, text)',
    'public.direct_mark_delivery_failed(uuid, uuid, text)',
    'public.direct_pickup_ready(uuid, uuid)',
    'public.direct_pickup_collected(uuid, uuid, text, text)'
  ];
begin
  foreach fn in array fns loop
    execute format('revoke all on function %s from public;', fn);
    execute format('revoke all on function %s from anon;', fn);
    execute format('revoke all on function %s from authenticated;', fn);
    execute format('grant execute on function %s to service_role;', fn);
  end loop;
end $$;

comment on function public.direct_dispatch_batch(uuid, uuid, boolean, text) is
  'Atomically dispatch every active member of a dispatch batch (idempotent, '
  'lock-guarded, verification-gated with audited override). Sets dispatch_status '
  'and dispatched_at per order and the batch actual_dispatch_time. Never touches '
  'payment. SECURITY DEFINER; EXECUTE limited to service_role.';
