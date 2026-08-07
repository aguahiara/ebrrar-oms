-- Activity 8C — local DB integration smoke test for delivery operations.
--
-- Run against a CLEAN LOCAL Supabase database only (never remote/linked).
--   docker cp sql/tests/047_delivery_ops_smoke.sql <db>:/tmp/s.sql
--   docker exec <db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/s.sql
-- One transaction, ROLLED BACK at the end. Any failed assertion aborts non-zero.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_cust uuid; v_batch1 uuid; v_batch2 uuid; v_ord uuid; v_ord2 uuid;
  v_del uuid; v_del2 uuid;
  v_actor uuid := gen_random_uuid();
  v_drv uuid; v_drv_inactive uuid; v_veh uuid;
  v_ob1 uuid; v_ob2 uuid;
  v_res jsonb; v_exc uuid;
  v_seq1 int; v_seq2 int;
  v_paid numeric; v_attempts int;
begin
  -- ── Fixtures ───────────────────────────────────────────────────────────────
  insert into direct_customers (full_name, mobile_raw, mobile_normalized)
    values ('Ada Delivery', '08031111111', '2348031111111') returning id into v_cust;
  insert into order_batch (service_day, channel) values (current_date, 'DirectCustomer') returning id into v_ob1;
  insert into order_batch (service_day, channel) values (current_date, 'DirectCustomer') returning id into v_ob2;

  insert into direct_orders (order_reference, direct_customer_id, service_day, fulfilment_status,
      payment_status, fulfilment_method, grand_total, amount_paid, balance_due, order_batch_id, exploded_at)
    values ('DCO-8C-0001', v_cust, current_date, 'approved_for_production', 'payment_pending', 'delivery',
      15000, 0, 15000, v_ob1, now()) returning id into v_ord;
  insert into direct_orders (order_reference, direct_customer_id, service_day, fulfilment_status,
      payment_status, fulfilment_method, grand_total, amount_paid, balance_due, order_batch_id, exploded_at)
    values ('DCO-8C-0002', v_cust, current_date, 'approved_for_production', 'payment_pending', 'delivery',
      8000, 0, 8000, v_ob2, now()) returning id into v_ord2;

  insert into direct_order_deliveries (direct_order_id, fulfilment_method, dispatch_status, packaging_status, delivery_charge_snapshot)
    values (v_ord, 'delivery', 'pending', 'verified', 0) returning id into v_del;
  insert into direct_order_deliveries (direct_order_id, fulfilment_method, dispatch_status, packaging_status, delivery_charge_snapshot)
    values (v_ord2, 'delivery', 'pending', 'verified', 0) returning id into v_del2;

  insert into direct_drivers (name, mobile, active) values ('Emeka', '08055551234', true) returning id into v_drv;
  insert into direct_drivers (name, active) values ('Retired Ronke', false) returning id into v_drv_inactive;
  insert into direct_vehicles (registration_number, active) values ('SMK-TEST-01', true) returning id into v_veh;

  -- ── C: vehicle constraints ─────────────────────────────────────────────────
  -- Duplicate registration rejected (case-insensitive unique index)
  begin
    insert into direct_vehicles (registration_number, active) values ('smk-test-01', true);
    raise exception 'FAIL: duplicate registration allowed';
  exception when unique_violation then null; end;

  -- ── B: inactive driver assignment blocked ──────────────────────────────────
  begin
    perform direct_assign_delivery(v_ord, v_drv_inactive, null, v_actor);
    raise exception 'FAIL: inactive driver assigned';
  exception when check_violation then null; end;

  -- Active assignment + snapshot
  perform direct_assign_delivery(v_ord, v_drv, v_veh, v_actor);
  perform 1 from direct_order_deliveries where id = v_del
    and assigned_driver_name_snapshot='Emeka' and assigned_vehicle_registration_snapshot='SMK-TEST-01';
  if not found then raise exception 'FAIL: assignment snapshot not applied'; end if;

  -- Inactive vehicle assignment blocked
  update direct_vehicles set active=false where id=v_veh;
  begin
    perform direct_assign_delivery(v_ord2, v_drv, v_veh, v_actor);
    raise exception 'FAIL: inactive vehicle assigned';
  exception when check_violation then null; end;
  update direct_vehicles set active=true where id=v_veh;

  -- ── E: sequencing ──────────────────────────────────────────────────────────
  v_batch1 := (direct_create_dispatch_batch(jsonb_build_object('service_date', current_date::text, 'created_by', v_actor::text))->>'id')::uuid;
  perform direct_add_order_to_batch(v_batch1, v_ord, v_actor);
  perform direct_add_order_to_batch(v_batch1, v_ord2, v_actor);
  select sequence_no into v_seq1 from dispatch_batch_orders where dispatch_batch_id=v_batch1 and direct_order_id=v_ord and is_active;
  select sequence_no into v_seq2 from dispatch_batch_orders where dispatch_batch_id=v_batch1 and direct_order_id=v_ord2 and is_active;
  if v_seq1 <> 1 or v_seq2 <> 2 then raise exception 'FAIL: default sequence % %', v_seq1, v_seq2; end if;

  -- Resequence (swap) atomically
  perform direct_resequence_batch(v_batch1, array[v_ord2, v_ord]::uuid[], v_actor);
  select sequence_no into v_seq1 from dispatch_batch_orders where dispatch_batch_id=v_batch1 and direct_order_id=v_ord and is_active;
  if v_seq1 <> 2 then raise exception 'FAIL: resequence swap (expected 2 got %)', v_seq1; end if;

  -- Mismatched sequence rejected
  begin
    perform direct_resequence_batch(v_batch1, array[v_ord]::uuid[], v_actor);
    raise exception 'FAIL: incomplete resequence allowed';
  exception when check_violation then null; end;

  -- ── Dispatch → attempt opened ──────────────────────────────────────────────
  perform direct_dispatch_batch(v_batch1, v_actor);
  select count(*) into v_attempts from direct_delivery_attempts where direct_order_id=v_ord and outcome='in_progress';
  if v_attempts <> 1 then raise exception 'FAIL: dispatch did not open one attempt (%)', v_attempts; end if;

  -- ── F/G: structured failure + exception (reason mandatory, idempotent) ──────
  begin
    perform direct_record_delivery_failure(jsonb_build_object('direct_order_id', v_ord, 'actor', v_actor::text, 'reason', ''));
    raise exception 'FAIL: empty failure reason accepted';
  exception when check_violation then null; end;

  v_res := direct_record_delivery_failure(jsonb_build_object(
    'direct_order_id', v_ord, 'actor', v_actor::text, 'category', 'incorrect_address',
    'reason', 'Address not found', 'details', 'Gate closed', 'idempotency_key', 'exc-key-1'));
  v_exc := (v_res->>'exception_id')::uuid;
  perform 1 from direct_order_deliveries where id=v_del and dispatch_status='delivery_failed';
  if not found then raise exception 'FAIL: not marked failed'; end if;
  perform 1 from direct_delivery_attempts where direct_order_id=v_ord and outcome='failed' and failure_category='incorrect_address';
  if not found then raise exception 'FAIL: attempt not closed failed'; end if;
  -- idempotent by key
  if (direct_record_delivery_failure(jsonb_build_object('direct_order_id', v_ord, 'actor', v_actor::text,
       'reason', 'x', 'idempotency_key', 'exc-key-1'))->>'idempotent')::boolean is not true then
    raise exception 'FAIL: failure not idempotent';
  end if;

  -- ── G: resolve exception (re_dispatch; reason mandatory) ────────────────────
  begin
    perform direct_resolve_exception(v_exc, 're_dispatch', '', v_actor);
    raise exception 'FAIL: empty resolution reason accepted';
  exception when check_violation then null; end;
  perform direct_resolve_exception(v_exc, 're_dispatch', 'Corrected address, retry', v_actor);
  perform 1 from direct_delivery_exceptions where id=v_exc and status='resolved' and resolution_outcome='re_dispatch';
  if not found then raise exception 'FAIL: exception not resolved'; end if;
  perform 1 from direct_order_deliveries where id=v_del and dispatch_status='pending' and dispatch_batch_id is null;
  if not found then raise exception 'FAIL: delivery not reset for re-dispatch'; end if;

  -- ── H: re-dispatch into a new batch (original attempt preserved) ────────────
  v_batch2 := (direct_create_dispatch_batch(jsonb_build_object('service_date', current_date::text, 'created_by', v_actor::text))->>'id')::uuid;
  perform direct_redispatch_order(v_ord, v_batch2, v_actor, v_drv, v_veh);
  -- idempotent re-dispatch
  perform direct_redispatch_order(v_ord, v_batch2, v_actor);
  perform 1 from dispatch_batch_orders where dispatch_batch_id=v_batch2 and direct_order_id=v_ord and is_active;
  if not found then raise exception 'FAIL: not in new batch'; end if;
  -- original failed attempt still present
  perform 1 from direct_delivery_attempts where direct_order_id=v_ord and attempt_no=1 and outcome='failed';
  if not found then raise exception 'FAIL: original attempt not preserved'; end if;
  -- dispatch new batch → attempt 2 opens
  perform direct_dispatch_batch(v_batch2, v_actor);
  perform 1 from direct_delivery_attempts where direct_order_id=v_ord and attempt_no=2 and outcome='in_progress';
  if not found then raise exception 'FAIL: second attempt not opened'; end if;

  -- ── I: pay-on-delivery collection via the ledger ────────────────────────────
  -- overpayment rejected
  begin
    perform direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
      'amount', '20000', 'payment_method', 'cash', 'recorded_by', v_actor::text));
    raise exception 'FAIL: overpayment accepted';
  exception when check_violation then null; end;
  -- invalid method rejected
  begin
    perform direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
      'amount', '1000', 'payment_method', 'card', 'recorded_by', v_actor::text));
    raise exception 'FAIL: invalid collection method accepted';
  exception when check_violation then null; end;

  -- valid collection 5000 + mark delivered atomically
  v_res := direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
    'amount', '5000', 'payment_method', 'cash', 'reference', 'COLL-001', 'recorded_by', v_actor::text,
    'also_mark_delivered', true, 'recipient', 'Ada'));
  select amount_paid into v_paid from direct_orders where id=v_ord;
  if v_paid <> 5000 then raise exception 'FAIL: ledger amount_paid % (expected 5000)', v_paid; end if;
  perform 1 from direct_order_deliveries where id=v_del and dispatch_status='delivered';
  if not found then raise exception 'FAIL: collection+delivered not atomic'; end if;

  -- duplicate reference rejected
  begin
    perform direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
      'amount', '1000', 'payment_method', 'cash', 'reference', 'COLL-001', 'recorded_by', v_actor::text));
    raise exception 'FAIL: duplicate collection reference accepted';
  exception when unique_violation then null; end;

  -- idempotency key → single payment
  perform direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
    'amount', '2000', 'payment_method', 'pos', 'idempotency_key', 'coll-idem-1', 'recorded_by', v_actor::text));
  perform direct_record_delivery_collection(jsonb_build_object('direct_order_id', v_ord,
    'amount', '2000', 'payment_method', 'pos', 'idempotency_key', 'coll-idem-1', 'recorded_by', v_actor::text));
  select count(*) into v_attempts from direct_order_payments where direct_order_id=v_ord and idempotency_key='coll-idem-1';
  if v_attempts <> 1 then raise exception 'FAIL: collection idempotency created % rows', v_attempts; end if;
  select amount_paid into v_paid from direct_orders where id=v_ord;
  if v_paid <> 7000 then raise exception 'FAIL: reconciled amount_paid % (expected 7000)', v_paid; end if;

  raise notice 'ALL 8C SMOKE ASSERTIONS PASSED';
end $$;

rollback;
