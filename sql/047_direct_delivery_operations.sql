-- 047 — Direct Customer Ordering: driver run sheets, delivery sequencing,
-- structured delivery exceptions, controlled re-dispatch, and pay-on-delivery
-- collection (Activity 8C).
--
-- Additive and idempotent. Does NOT rewrite migrations 031–046. It EXTENDS the
-- 8B dispatch layer:
--   • driver/vehicle snapshots on the delivery record (history preserved when
--     masters are later edited/deactivated);
--   • manual delivery sequence within a dispatch batch;
--   • immutable per-order delivery ATTEMPTS (versioning for re-dispatch);
--   • structured delivery exceptions + resolution;
--   • controlled re-dispatch into a new batch (one active attempt at a time);
--   • pay-on-delivery collection that flows through the Activity 8A payment
--     ledger (record_direct_payment) — collection NEVER writes amount_paid /
--     payment_status directly, and drivers can never reverse a payment.
--
-- Security posture mirrors 043/045/046: every function is SECURITY DEFINER with
-- a pinned search_path; EXECUTE is revoked from PUBLIC/anon/authenticated and
-- granted only to service_role. Row locks + idempotency guards prevent duplicate
-- attempts, conflicting batch membership, duplicate collection and lost
-- resequencing. Mirrored byte-identically under sql/ + supabase/migrations/.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Driver / vehicle snapshots + manual sequence column
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.direct_order_deliveries
  add column if not exists assigned_driver_name_snapshot        text,
  add column if not exists assigned_driver_mobile_snapshot      text,
  add column if not exists assigned_vehicle_registration_snapshot text;

alter table public.dispatch_batch_orders
  add column if not exists sequence_no integer;

-- Unique sequence within an active batch membership.
create unique index if not exists idx_dbo_sequence
  on public.dispatch_batch_orders (dispatch_batch_id, sequence_no)
  where is_active and sequence_no is not null;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Delivery attempts (immutable versioned attempt history)
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.direct_delivery_attempts (
  id                            uuid primary key default gen_random_uuid(),
  direct_order_id               uuid not null references public.direct_orders(id) on delete cascade,
  direct_order_delivery_id      uuid not null references public.direct_order_deliveries(id) on delete cascade,
  attempt_no                    integer not null,
  dispatch_batch_id             uuid references public.dispatch_batches(id),
  driver_id                     uuid,
  driver_name_snapshot          text,
  driver_mobile_snapshot        text,
  vehicle_id                    uuid,
  vehicle_registration_snapshot text,
  planned_dispatch_time         timestamptz,
  dispatched_at                 timestamptz,
  outcome                       text not null default 'in_progress',
  -- 'in_progress' | 'delivered' | 'failed' | 'returned' | 'cancelled' | 'undeliverable'
  recipient_name                text,
  delivered_at                  timestamptz,
  failure_category              text,
  failure_reason                text,
  created_at                    timestamptz not null default now(),
  created_by                    uuid,
  updated_at                    timestamptz,
  updated_by                    uuid,
  constraint dda_outcome_check check (outcome in
    ('in_progress','delivered','failed','returned','cancelled','undeliverable')),
  constraint dda_attempt_unique unique (direct_order_id, attempt_no)
);
-- At most one open attempt per order.
create unique index if not exists idx_dda_one_open
  on public.direct_delivery_attempts (direct_order_id) where outcome = 'in_progress';
create index if not exists idx_dda_order on public.direct_delivery_attempts (direct_order_id);
create index if not exists idx_dda_batch on public.direct_delivery_attempts (dispatch_batch_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Structured delivery exceptions + resolution
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.direct_delivery_exceptions (
  id                        uuid primary key default gen_random_uuid(),
  direct_order_id           uuid not null references public.direct_orders(id) on delete cascade,
  direct_order_delivery_id  uuid not null references public.direct_order_deliveries(id) on delete cascade,
  delivery_attempt_id       uuid references public.direct_delivery_attempts(id),
  category                  text not null,
  -- 'customer_unavailable' | 'incorrect_address' | 'customer_reschedule'
  -- | 'access_denied' | 'damaged_package' | 'incomplete_order'
  -- | 'payment_issue' | 'vehicle_driver_issue' | 'other'
  details                   text,
  next_action_date          date,
  eligible_for_redispatch   boolean not null default true,
  management_review_required boolean not null default false,
  status                    text not null default 'open',   -- 'open' | 'resolved'
  resolution_outcome        text,
  -- 're_dispatch' | 'return_to_pickup' | 'customer_collected' | 'cancelled' | 'undeliverable'
  resolution_reason         text,
  resolved_by               uuid,
  resolved_at               timestamptz,
  idempotency_key           text,
  created_by                uuid,
  created_at                timestamptz not null default now(),
  constraint dde_category_check check (category in
    ('customer_unavailable','incorrect_address','customer_reschedule','access_denied',
     'damaged_package','incomplete_order','payment_issue','vehicle_driver_issue','other')),
  constraint dde_status_check check (status in ('open','resolved')),
  constraint dde_resolution_check check (resolution_outcome is null or resolution_outcome in
    ('re_dispatch','return_to_pickup','customer_collected','cancelled','undeliverable'))
);
create unique index if not exists idx_dde_idempotency
  on public.direct_delivery_exceptions (idempotency_key) where idempotency_key is not null;
create index if not exists idx_dde_order on public.direct_delivery_exceptions (direct_order_id);
create index if not exists idx_dde_status on public.direct_delivery_exceptions (status);

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Snapshot helpers
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public._direct_apply_assignment_snapshot(p_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.direct_order_deliveries d set
    assigned_driver_name_snapshot         = drv.name,
    assigned_driver_mobile_snapshot       = drv.mobile,
    assigned_vehicle_registration_snapshot = veh.registration_number
  from (select id from public.direct_order_deliveries where id = p_delivery_id) self
  left join public.direct_drivers drv on drv.id = (select assigned_driver_id from public.direct_order_deliveries where id = p_delivery_id)
  left join public.direct_vehicles veh on veh.id = (select assigned_vehicle_id from public.direct_order_deliveries where id = p_delivery_id)
  where d.id = p_delivery_id;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Driver/vehicle active guards + snapshots on assignment (replaces 046)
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

  -- Active-master guards (8C): inactive drivers/vehicles cannot be assigned.
  if p_driver_id is not null and not exists
     (select 1 from public.direct_drivers where id = p_driver_id and active) then
    raise exception 'Driver is not active' using errcode = 'check_violation';
  end if;
  if p_vehicle_id is not null and not exists
     (select 1 from public.direct_vehicles where id = p_vehicle_id and active) then
    raise exception 'Vehicle is not active' using errcode = 'check_violation';
  end if;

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
  perform public._direct_apply_assignment_snapshot(v_del.id);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'assigned', 'Driver assigned', p_actor);

  return jsonb_build_object('dispatch_status', 'assigned',
    'assigned_driver_id', p_driver_id, 'idempotent', false);
end;
$$;

-- Batch creation with active-master guards (replaces 046).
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
  v_driver uuid := nullif(p->>'assigned_driver_id','')::uuid;
  v_veh    uuid := nullif(p->>'assigned_vehicle_id','')::uuid;
begin
  if v_date is null then
    raise exception 'service_date is required' using errcode = 'check_violation';
  end if;
  if v_driver is not null and not exists (select 1 from public.direct_drivers where id = v_driver and active) then
    raise exception 'Driver is not active' using errcode = 'check_violation';
  end if;
  if v_veh is not null and not exists (select 1 from public.direct_vehicles where id = v_veh and active) then
    raise exception 'Vehicle is not active' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtext('dispatch_batch:'||v_date::text));
  select count(*) + 1 into v_seq from public.dispatch_batches where service_date = v_date;
  v_ref := 'DDB-' || to_char(v_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0');

  insert into public.dispatch_batches (
    batch_reference, service_date, delivery_zone_id, route_label,
    assigned_driver_id, assigned_vehicle_id, planned_dispatch_time, notes, created_by
  ) values (
    v_ref, v_date, nullif(p->>'delivery_zone_id','')::uuid, nullif(p->>'route_label',''),
    v_driver, v_veh, nullif(p->>'planned_dispatch_time','')::timestamptz, nullif(p->>'notes',''),
    nullif(p->>'created_by','')::uuid
  ) returning id into v_id;

  return jsonb_build_object('id', v_id, 'batch_reference', v_ref, 'status', 'draft');
end;
$$;

-- Add-to-batch: default next sequence + snapshot on assignment (replaces 046).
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
  v_seq   int;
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
  if v_del.dispatch_status in ('dispatched','in_transit','delivered','failed','returned','cancelled') then
    raise exception 'Order in status % cannot be batched', v_del.dispatch_status using errcode = 'check_violation';
  end if;

  if exists (select 1 from public.dispatch_batch_orders
              where dispatch_batch_id = p_batch_id and direct_order_id = p_order_id and is_active) then
    return jsonb_build_object('batch_id', p_batch_id, 'direct_order_id', p_order_id, 'idempotent', true);
  end if;

  select coalesce(max(sequence_no), 0) + 1 into v_seq
    from public.dispatch_batch_orders where dispatch_batch_id = p_batch_id and is_active;

  begin
    insert into public.dispatch_batch_orders
      (dispatch_batch_id, direct_order_id, direct_order_delivery_id, added_by, sequence_no)
    values
      (p_batch_id, p_order_id, v_del.id, p_actor, v_seq);
  exception when unique_violation then
    raise exception 'Order is already in another active dispatch batch' using errcode = 'unique_violation';
  end;

  update public.direct_order_deliveries set
    dispatch_batch_id   = p_batch_id,
    assigned_driver_id  = coalesce(assigned_driver_id, v_batch.assigned_driver_id),
    assigned_vehicle_id = coalesce(assigned_vehicle_id, v_batch.assigned_vehicle_id),
    dispatch_status     = case when dispatch_status in ('pending','delivery_failed') and v_batch.assigned_driver_id is not null
                               then 'assigned' else dispatch_status end,
    updated_at = now(), updated_by = p_actor
  where id = v_del.id;
  perform public._direct_apply_assignment_snapshot(v_del.id);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, v_del.dispatch_status,
     'Added to dispatch batch', v_batch.batch_reference, p_actor);

  return jsonb_build_object('batch_id', p_batch_id, 'direct_order_id', p_order_id,
    'sequence_no', v_seq, 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. Manual resequencing (atomic, unique, non-terminal only)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_resequence_batch(
  p_batch_id uuid, p_order_ids uuid[], p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_batch  record;
  v_active int;
  v_given  int := array_length(p_order_ids, 1);
begin
  select * into v_batch from public.dispatch_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Dispatch batch not found' using errcode = 'no_data_found';
  end if;
  if v_batch.status not in ('draft', 'ready') then
    raise exception 'Cannot resequence a % batch', v_batch.status using errcode = 'check_violation';
  end if;

  select count(*) into v_active from public.dispatch_batch_orders
    where dispatch_batch_id = p_batch_id and is_active;
  if coalesce(v_given, 0) <> v_active then
    raise exception 'Sequence must list every active order exactly once' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from unnest(p_order_ids) oid
    where not exists (select 1 from public.dispatch_batch_orders
                       where dispatch_batch_id = p_batch_id and direct_order_id = oid and is_active)
  ) then
    raise exception 'Sequence references an order not in this active batch' using errcode = 'check_violation';
  end if;

  -- Two-phase within the same transaction: the partial unique index
  -- (idx_dbo_sequence) is checked per-row, so a direct swap would transiently
  -- collide. Null every active sequence first (NULLs are exempt from the partial
  -- index), then assign 1..n — any permutation applies atomically, and a failure
  -- rolls back to the prior sequence.
  update public.dispatch_batch_orders
     set sequence_no = null
   where dispatch_batch_id = p_batch_id and is_active;

  update public.dispatch_batch_orders m
     set sequence_no = s.seq
    from (select oid, ordinality::int as seq
            from unnest(p_order_ids) with ordinality as t(oid, ordinality)) s
   where m.dispatch_batch_id = p_batch_id and m.direct_order_id = s.oid and m.is_active;

  return jsonb_build_object('batch_id', p_batch_id, 'sequenced', v_given);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. Dispatch opens a delivery attempt per order (replaces 046)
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
  v_attempt_no int;
begin
  select * into v_batch from public.dispatch_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Dispatch batch not found' using errcode = 'no_data_found';
  end if;

  if v_batch.status in ('dispatched', 'completed') then
    return jsonb_build_object('batch_id', p_batch_id, 'status', v_batch.status,
      'already_dispatched', true,
      'dispatched_count', (select count(*) from public.dispatch_batch_orders
                            where dispatch_batch_id = p_batch_id and is_active));
  end if;
  if v_batch.status = 'cancelled' then
    raise exception 'Cannot dispatch a cancelled batch' using errcode = 'check_violation';
  end if;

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
    select m.direct_order_id, m.direct_order_delivery_id, d.dispatch_status, d.packaging_status,
           d.assigned_driver_id, d.assigned_vehicle_id, d.assigned_driver_name_snapshot,
           d.assigned_driver_mobile_snapshot, d.assigned_vehicle_registration_snapshot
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

      -- Open a new immutable delivery attempt (versioning for re-dispatch).
      select coalesce(max(attempt_no), 0) + 1 into v_attempt_no
        from public.direct_delivery_attempts where direct_order_id = v_member.direct_order_id;
      insert into public.direct_delivery_attempts (
        direct_order_id, direct_order_delivery_id, attempt_no, dispatch_batch_id,
        driver_id, driver_name_snapshot, driver_mobile_snapshot,
        vehicle_id, vehicle_registration_snapshot,
        planned_dispatch_time, dispatched_at, outcome, created_by
      ) values (
        v_member.direct_order_id, v_member.direct_order_delivery_id, v_attempt_no, p_batch_id,
        v_member.assigned_driver_id, v_member.assigned_driver_name_snapshot, v_member.assigned_driver_mobile_snapshot,
        v_member.assigned_vehicle_id, v_member.assigned_vehicle_registration_snapshot,
        v_batch.planned_dispatch_time, now(), 'in_progress', p_actor
      );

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
-- 8. Delivered closes the open attempt (replaces 046)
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

  update public.direct_delivery_attempts set
    outcome = 'delivered', delivered_at = now(),
    recipient_name = coalesce(p_recipient, recipient_name),
    updated_at = now(), updated_by = p_actor
  where direct_order_id = p_order_id and outcome = 'in_progress';

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_order_id, 'dispatch', v_del.dispatch_status, 'delivered', 'Delivered', p_note, p_actor);

  return jsonb_build_object('dispatch_status', 'delivered', 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. Failure with a structured exception (mandatory reason)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_record_delivery_failure(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id uuid := (p->>'direct_order_id')::uuid;
  v_reason   text := nullif(p->>'reason','');
  v_category text := coalesce(nullif(p->>'category',''), 'other');
  v_key      text := nullif(p->>'idempotency_key','');
  v_actor    uuid := nullif(p->>'actor','')::uuid;
  v_del      record;
  v_attempt  uuid;
  v_exc_id   uuid;
  v_existing uuid;
begin
  if v_reason is null then
    raise exception 'A failure reason is required' using errcode = 'check_violation';
  end if;

  -- Idempotent by exception key.
  if v_key is not null then
    select id into v_existing from public.direct_delivery_exceptions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('exception_id', v_existing, 'dispatch_status', 'delivery_failed', 'idempotent', true);
    end if;
  end if;

  select * into v_del from public.direct_order_deliveries
    where direct_order_id = v_order_id for update;
  if not found then
    raise exception 'Delivery record not found' using errcode = 'no_data_found';
  end if;
  if v_del.dispatch_status = 'delivery_failed' then
    -- Already failed: still allow attaching the structured exception once.
    null;
  elsif v_del.dispatch_status not in ('dispatched', 'in_transit') then
    raise exception 'Only a dispatched order can be marked failed (current: %)', v_del.dispatch_status
      using errcode = 'check_violation';
  else
    update public.direct_order_deliveries set
      dispatch_status = 'delivery_failed', delivery_exception_reason = v_reason,
      updated_at = now(), updated_by = v_actor
    where id = v_del.id;

    insert into public.direct_order_status_history
      (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
    values (v_order_id, 'dispatch', v_del.dispatch_status, 'delivery_failed', v_reason, v_actor);
  end if;

  -- Close the open attempt as failed (immutable history preserved).
  update public.direct_delivery_attempts set
    outcome = 'failed', failure_category = v_category, failure_reason = v_reason,
    updated_at = now(), updated_by = v_actor
  where direct_order_id = v_order_id and outcome = 'in_progress'
  returning id into v_attempt;

  insert into public.direct_delivery_exceptions (
    direct_order_id, direct_order_delivery_id, delivery_attempt_id, category, details,
    next_action_date, eligible_for_redispatch, management_review_required, idempotency_key, created_by
  ) values (
    v_order_id, v_del.id, v_attempt, v_category, nullif(p->>'details',''),
    nullif(p->>'next_action_date','')::date,
    coalesce((p->>'eligible_for_redispatch')::boolean, true),
    coalesce((p->>'management_review_required')::boolean, false),
    v_key, v_actor
  ) returning id into v_exc_id;

  return jsonb_build_object('exception_id', v_exc_id, 'dispatch_status', 'delivery_failed', 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 10. Exception resolution (mandatory reason; payment untouched)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_resolve_exception(
  p_exception_id uuid, p_outcome text, p_reason text, p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_exc record;
  v_del record;
begin
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A resolution reason is required' using errcode = 'check_violation';
  end if;
  if p_outcome not in ('re_dispatch','return_to_pickup','customer_collected','cancelled','undeliverable') then
    raise exception 'Invalid resolution outcome %', p_outcome using errcode = 'check_violation';
  end if;

  select * into v_exc from public.direct_delivery_exceptions where id = p_exception_id for update;
  if not found then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  if v_exc.status = 'resolved' then
    return jsonb_build_object('exception_id', p_exception_id, 'status', 'resolved',
      'resolution_outcome', v_exc.resolution_outcome, 'idempotent', true);
  end if;

  select * into v_del from public.direct_order_deliveries where id = v_exc.direct_order_delivery_id for update;

  update public.direct_delivery_exceptions set
    status = 'resolved', resolution_outcome = p_outcome, resolution_reason = p_reason,
    resolved_by = p_actor, resolved_at = now()
  where id = p_exception_id;

  -- Apply the operational side-effect. Payment is NEVER changed here.
  if p_outcome = 're_dispatch' then
    -- Make the delivery re-dispatchable: clear the failed batch membership so it
    -- can join a new batch. The prior failed attempt stays immutable.
    update public.dispatch_batch_orders set is_active = false, removed_at = now(), removed_by = p_actor
      where direct_order_id = v_exc.direct_order_id and is_active;
    update public.direct_order_deliveries set
      dispatch_status = 'pending', dispatch_batch_id = null, updated_at = now(), updated_by = p_actor
    where id = v_del.id;
  elsif p_outcome = 'return_to_pickup' then
    update public.direct_order_deliveries set dispatch_status = 'returned', updated_at = now(), updated_by = p_actor
      where id = v_del.id;
  elsif p_outcome = 'customer_collected' then
    update public.direct_order_deliveries set dispatch_status = 'collected', collected_at = now(),
      updated_at = now(), updated_by = p_actor where id = v_del.id;
    update public.direct_delivery_attempts set outcome = 'returned', updated_at = now(), updated_by = p_actor
      where id = v_exc.delivery_attempt_id;
  elsif p_outcome = 'cancelled' then
    update public.direct_order_deliveries set dispatch_status = 'cancelled', updated_at = now(), updated_by = p_actor
      where id = v_del.id;
    update public.direct_delivery_attempts set outcome = 'cancelled', updated_at = now(), updated_by = p_actor
      where id = v_exc.delivery_attempt_id;
  elsif p_outcome = 'undeliverable' then
    update public.direct_delivery_attempts set outcome = 'undeliverable', updated_at = now(), updated_by = p_actor
      where id = v_exc.delivery_attempt_id;
    -- delivery stays delivery_failed (terminal); flagged undeliverable via the exception.
  end if;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (v_exc.direct_order_id, 'dispatch', 'delivery_failed', 'exception_resolved:'||p_outcome, p_reason, null, p_actor);

  return jsonb_build_object('exception_id', p_exception_id, 'status', 'resolved',
    'resolution_outcome', p_outcome, 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 11. Controlled re-dispatch into a new batch (idempotent, one active attempt)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_redispatch_order(
  p_order_id uuid, p_new_batch_id uuid, p_actor uuid,
  p_driver_id uuid default null, p_vehicle_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_del   record;
begin
  -- Lock the target batch first to serialise concurrent re-dispatch requests for
  -- the same order into the same batch (only one wins the insert below).
  perform 1 from public.dispatch_batches where id = p_new_batch_id for update;

  select * into v_del from public.direct_order_deliveries where direct_order_id = p_order_id for update;
  if not found then
    raise exception 'Delivery record not found' using errcode = 'no_data_found';
  end if;

  -- Idempotent: already an active member of the TARGET batch → return unchanged
  -- (a repeat / concurrent request creates no second active attempt).
  if exists (
    select 1 from public.dispatch_batch_orders
     where dispatch_batch_id = p_new_batch_id and direct_order_id = p_order_id and is_active
  ) then
    return jsonb_build_object('direct_order_id', p_order_id, 'new_batch_id', p_new_batch_id,
      're_dispatched', true, 'idempotent', true);
  end if;

  -- Eligibility: a failed/returned delivery with an eligible exception.
  if v_del.dispatch_status not in ('delivery_failed', 'returned', 'pending') then
    raise exception 'Order is not eligible for re-dispatch from status %', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.direct_delivery_exceptions
     where direct_order_id = p_order_id and eligible_for_redispatch
  ) then
    raise exception 'Order has no re-dispatch-eligible exception' using errcode = 'check_violation';
  end if;

  -- Optional new driver/vehicle (must be active).
  if p_driver_id is not null then
    if not exists (select 1 from public.direct_drivers where id = p_driver_id and active) then
      raise exception 'Driver is not active' using errcode = 'check_violation';
    end if;
    update public.direct_order_deliveries set assigned_driver_id = p_driver_id where id = v_del.id;
  end if;
  if p_vehicle_id is not null then
    if not exists (select 1 from public.direct_vehicles where id = p_vehicle_id and active) then
      raise exception 'Vehicle is not active' using errcode = 'check_violation';
    end if;
    update public.direct_order_deliveries set assigned_vehicle_id = p_vehicle_id where id = v_del.id;
  end if;

  -- Release the prior (failed) batch membership so the delivery can join a new
  -- batch. The prior failed ATTEMPT stays immutable — only membership is cleared.
  update public.dispatch_batch_orders set is_active = false, removed_at = now(), removed_by = p_actor
    where direct_order_id = p_order_id and is_active;

  -- Reset to a pending state for the new batch; prior attempt stays immutable.
  update public.direct_order_deliveries set
    dispatch_status = 'pending', dispatch_batch_id = null,
    delivery_exception_reason = null, updated_at = now(), updated_by = p_actor
  where id = v_del.id and dispatch_status <> 'pending';
  perform public._direct_apply_assignment_snapshot(v_del.id);

  -- Join the new batch (conflict-guarded via add_order_to_batch).
  perform public.direct_add_order_to_batch(p_new_batch_id, p_order_id, p_actor);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values (p_order_id, 'dispatch', v_del.dispatch_status, 're_dispatched', 'Re-dispatched to new batch', p_actor);

  return jsonb_build_object('direct_order_id', p_order_id, 'new_batch_id', p_new_batch_id,
    're_dispatched', true, 'idempotent', false);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 12. Pay-on-delivery collection via the Activity 8A ledger (never direct)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.direct_record_delivery_collection(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id uuid := (p->>'direct_order_id')::uuid;
  v_method   text := p->>'payment_method';
  v_pay      jsonb;
  v_del      jsonb := '{}'::jsonb;
  v_status   record;
begin
  if v_method not in ('cash','pos','bank_transfer') then
    raise exception 'Collection method must be cash, pos or bank_transfer' using errcode = 'check_violation';
  end if;

  -- Record the payment through the trusted ledger function (handles overpayment,
  -- duplicate reference, idempotency and header reconciliation). This NEVER
  -- writes amount_paid/payment_status directly.
  v_pay := public.record_direct_payment(jsonb_build_object(
    'direct_order_id', v_order_id,
    'amount', p->>'amount',
    'currency', coalesce(nullif(p->>'currency',''), 'NGN'),
    'payment_date', coalesce(nullif(p->>'payment_date',''), current_date::text),
    'payment_method', v_method,
    'reference', p->>'reference',
    'payer_name', p->>'payer_name',
    'notes', coalesce(nullif(p->>'notes',''), 'Collected on delivery'),
    'idempotency_key', p->>'idempotency_key',
    'recorded_by', p->>'recorded_by'
  ));

  -- Optionally confirm delivery in the SAME transaction (atomic: if the payment
  -- above raised, we never reach here; if this raises, the payment rolls back).
  if coalesce((p->>'also_mark_delivered')::boolean, false) then
    v_del := public.direct_mark_delivered(
      v_order_id, nullif(p->>'recorded_by','')::uuid,
      nullif(p->>'recipient',''), nullif(p->>'delivery_note','')
    );
  end if;

  return jsonb_build_object('collection', v_pay, 'delivery', v_del);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 13. RLS + grants (service-role-only)
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  t text;
  tables text[] := array['direct_delivery_attempts', 'direct_delivery_exceptions'];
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
-- 14. Lock down EXECUTE to service_role only
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  fn text;
  fns text[] := array[
    'public._direct_apply_assignment_snapshot(uuid)',
    'public.direct_resequence_batch(uuid, uuid[], uuid)',
    'public.direct_record_delivery_failure(jsonb)',
    'public.direct_resolve_exception(uuid, text, text, uuid)',
    'public.direct_redispatch_order(uuid, uuid, uuid, uuid, uuid)',
    'public.direct_record_delivery_collection(jsonb)'
  ];
begin
  foreach fn in array fns loop
    execute format('revoke all on function %s from public;', fn);
    execute format('revoke all on function %s from anon;', fn);
    execute format('revoke all on function %s from authenticated;', fn);
    execute format('grant execute on function %s to service_role;', fn);
  end loop;
end $$;

comment on function public.direct_record_delivery_collection(jsonb) is
  'Record a pay-on-delivery collection through the Activity 8A ledger '
  '(record_direct_payment) and optionally confirm delivery atomically. Never '
  'writes amount_paid/payment_status directly; never reverses. SECURITY DEFINER; '
  'EXECUTE limited to service_role.';
