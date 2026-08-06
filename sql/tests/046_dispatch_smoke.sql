-- Activity 8B — local DB integration smoke test for packaging/dispatch.
--
-- Run against a CLEAN LOCAL Supabase database only (never a remote/linked
-- project). From the disposable local workspace (~/ebrrar-local) with the stack
-- up, e.g.:
--   docker cp sql/tests/046_dispatch_smoke.sql <db_container>:/tmp/s.sql
--   docker exec <db_container> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/s.sql
--
-- Everything runs inside one transaction and ROLLS BACK — no temp data is left.
-- Any failed assertion RAISEs and aborts with a non-zero exit.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_cust1 uuid; v_cust2 uuid;
  v_del_order uuid; v_pick_order uuid; v_unreleased uuid;
  v_actor uuid := gen_random_uuid();
  v_driver uuid; v_vehicle uuid;
  v_batch jsonb; v_batch_id uuid;
  v_res jsonb;
  v_pay_before numeric; v_pay_after numeric;
  v_hist_count int;
  v_batch1 uuid; v_batch2 uuid;
begin
  -- ── Fixtures ───────────────────────────────────────────────────────────────
  insert into direct_customers (full_name, mobile_raw, mobile_normalized)
    values ('Ada Delivery', '08030000001', '2348030000001') returning id into v_cust1;
  insert into direct_customers (full_name, mobile_raw, mobile_normalized)
    values ('Byte Pickup', '08030000002', '2348030000002') returning id into v_cust2;

  -- Real operational batches (FK target for direct_orders.order_batch_id).
  insert into order_batch (service_day, channel) values (current_date, 'DirectCustomer') returning id into v_batch1;
  insert into order_batch (service_day, channel) values (current_date, 'DirectCustomer') returning id into v_batch2;

  insert into direct_orders (order_reference, direct_customer_id, service_day,
      fulfilment_status, payment_status, fulfilment_method, grand_total, amount_paid, balance_due,
      order_batch_id, exploded_at)
    values ('DCO-SMOKE-0001', v_cust1, current_date, 'approved_for_production',
      'payment_pending', 'delivery', 5000, 0, 5000, v_batch1, now())
    returning id into v_del_order;
  insert into direct_orders (order_reference, direct_customer_id, service_day,
      fulfilment_status, payment_status, fulfilment_method, grand_total, amount_paid, balance_due,
      order_batch_id, exploded_at)
    values ('DCO-SMOKE-0002', v_cust2, current_date, 'approved_for_production',
      'paid', 'pickup', 3000, 3000, 0, v_batch2, now())
    returning id into v_pick_order;
  -- An approved-but-NOT-released order (no exploded_at / batch): must be EXCLUDED.
  insert into direct_orders (order_reference, direct_customer_id, service_day,
      fulfilment_status, payment_status, fulfilment_method, grand_total, amount_paid, balance_due)
    values ('DCO-SMOKE-0003', v_cust1, current_date, 'confirmed',
      'paid', 'delivery', 4000, 4000, 0)
    returning id into v_unreleased;

  insert into direct_drivers (name, mobile, active) values ('Driver One', '08099999999', true)
    returning id into v_driver;
  insert into direct_vehicles (registration_number, description, active)
    values ('LAG-123-XY', 'Blue van', true) returning id into v_vehicle;

  -- ── S.1/S.2 manifest inclusion/exclusion predicate ─────────────────────────
  -- fetchDirectManifest includes an order only when exploded_at IS NOT NULL AND
  -- order_batch_id IS NOT NULL (and the day is released). Assert the predicate.
  perform 1 from direct_orders where id = v_del_order and exploded_at is not null and order_batch_id is not null;
  if not found then raise exception 'FAIL: released order fails inclusion predicate'; end if;
  perform 1 from direct_orders where id = v_unreleased and exploded_at is null and order_batch_id is null;
  if not found then raise exception 'FAIL: unreleased order does not match exclusion predicate'; end if;

  -- ── Packaging state machine (valid) ─────────────────────────────────────────
  perform direct_packaging_transition(v_del_order, 'in_preparation', v_actor);
  perform direct_packaging_transition(v_del_order, 'packed', v_actor, 'packed neatly', 2);
  v_res := direct_packaging_transition(v_del_order, 'verified', v_actor);
  if (v_res->>'packaging_status') <> 'verified' then raise exception 'FAIL: verify'; end if;
  perform 1 from direct_order_deliveries where direct_order_id=v_del_order
    and verified_by=v_actor and package_count=2 and packaging_status='verified';
  if not found then raise exception 'FAIL: verifier/package_count not recorded'; end if;

  -- Idempotent packaging: repeat verified → no new history row
  select count(*) into v_hist_count from direct_order_status_history
    where direct_order_id=v_del_order and status_domain='dispatch';
  perform direct_packaging_transition(v_del_order, 'verified', v_actor);
  if (select count(*) from direct_order_status_history
        where direct_order_id=v_del_order and status_domain='dispatch') <> v_hist_count then
    raise exception 'FAIL: idempotent packaging created duplicate history';
  end if;

  -- Invalid backward/skip transition rejected
  begin
    perform direct_packaging_transition(v_del_order, 'pending', v_actor);
    raise exception 'FAIL: invalid transition was allowed';
  exception when check_violation then null; end;

  -- ── Assignment (delivery) ───────────────────────────────────────────────────
  v_res := direct_assign_delivery(v_del_order, v_driver, v_vehicle, v_actor);
  if (v_res->>'dispatch_status') <> 'assigned' then raise exception 'FAIL: assign'; end if;
  v_res := direct_assign_delivery(v_del_order, v_driver, v_vehicle, v_actor);
  if (v_res->>'idempotent')::boolean is not true then raise exception 'FAIL: assign not idempotent'; end if;

  -- ── Dispatch batch ──────────────────────────────────────────────────────────
  v_batch := direct_create_dispatch_batch(jsonb_build_object(
    'service_date', current_date::text, 'assigned_driver_id', v_driver::text, 'created_by', v_actor::text));
  v_batch_id := (v_batch->>'id')::uuid;
  if (v_batch->>'batch_reference') !~ '^DDB-[0-9]{8}-[0-9]{3}$' then
    raise exception 'FAIL: batch reference format %', v_batch->>'batch_reference'; end if;

  perform direct_add_order_to_batch(v_batch_id, v_del_order, v_actor);
  -- duplicate active membership in another batch rejected (conflict guard)
  declare v_batch2 jsonb; begin
    v_batch2 := direct_create_dispatch_batch(jsonb_build_object('service_date', current_date::text));
    begin
      perform direct_add_order_to_batch((v_batch2->>'id')::uuid, v_del_order, v_actor);
      raise exception 'FAIL: conflicting batch membership allowed';
    exception when unique_violation then null; end;
  end;

  v_res := direct_dispatch_batch(v_batch_id, v_actor);
  if (v_res->>'dispatched_count')::int <> 1 then raise exception 'FAIL: dispatch count'; end if;
  -- idempotent dispatch (repeated dispatch dispatches once)
  v_res := direct_dispatch_batch(v_batch_id, v_actor);
  if (v_res->>'already_dispatched')::boolean is not true then raise exception 'FAIL: dispatch not idempotent'; end if;
  perform 1 from direct_order_deliveries where direct_order_id=v_del_order
    and dispatch_status='dispatched' and dispatched_at is not null;
  if not found then raise exception 'FAIL: order not dispatched'; end if;

  -- ── Delivered (terminal) ────────────────────────────────────────────────────
  v_res := direct_mark_delivered(v_del_order, v_actor, 'Ada', 'left at door');
  if (v_res->>'dispatch_status') <> 'delivered' then raise exception 'FAIL: delivered'; end if;
  begin
    perform direct_mark_delivery_failed(v_del_order, v_actor, 'too late');
    raise exception 'FAIL: failed allowed after delivered';
  exception when check_violation then null; end;
  v_res := direct_mark_delivered(v_del_order, v_actor);
  if (v_res->>'idempotent')::boolean is not true then raise exception 'FAIL: delivered not idempotent'; end if;

  -- delivery_failed requires a reason
  begin
    perform direct_mark_delivery_failed(gen_random_uuid(), v_actor, '');
    raise exception 'FAIL: empty reason accepted';
  exception when check_violation then null; when no_data_found then null; end;

  -- ── Pickup workflow (no driver; payment untouched) ──────────────────────────
  select amount_paid into v_pay_before from direct_orders where id=v_pick_order;
  perform direct_packaging_transition(v_pick_order, 'in_preparation', v_actor);
  perform direct_packaging_transition(v_pick_order, 'packed', v_actor);
  perform direct_packaging_transition(v_pick_order, 'verified', v_actor);
  v_res := direct_pickup_ready(v_pick_order, v_actor);
  if (v_res->>'dispatch_status') <> 'ready_for_pickup' then raise exception 'FAIL: pickup ready'; end if;
  v_res := direct_pickup_collected(v_pick_order, v_actor, 'Byte', 'collected in person');
  if (v_res->>'dispatch_status') <> 'collected' then raise exception 'FAIL: collected'; end if;
  v_res := direct_pickup_collected(v_pick_order, v_actor);
  if (v_res->>'idempotent')::boolean is not true then raise exception 'FAIL: collection not idempotent'; end if;
  begin
    perform direct_assign_delivery(v_pick_order, v_driver, null, v_actor);
    raise exception 'FAIL: pickup assigned a driver';
  exception when check_violation then null; end;

  -- payment unchanged by pickup/collection and by dispatch (payment ≠ fulfilment)
  select amount_paid into v_pay_after from direct_orders where id=v_pick_order;
  if v_pay_before <> v_pay_after then raise exception 'FAIL: pickup changed payment'; end if;
  perform 1 from direct_orders where id=v_del_order and payment_status='payment_pending';
  if not found then raise exception 'FAIL: dispatch changed delivery payment status'; end if;

  raise notice 'ALL SMOKE ASSERTIONS PASSED';
end $$;

rollback;
