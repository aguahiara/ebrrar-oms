-- Activity 8D — local DB integration smoke test for amendment / regeneration /
-- cancellation. Run against a CLEAN LOCAL Supabase database only.
--   docker cp sql/tests/048_amendment_smoke.sql <db>:/tmp/s.sql
--   docker exec <db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/s.sql
-- One transaction, ROLLED BACK at the end. Any failed assertion aborts non-zero.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_actor uuid := gen_random_uuid();
  v_sys uuid; v_cust uuid;
  v_ob_a uuid; v_a uuid; v_item_a uuid;
  v_b uuid; v_ob_c uuid; v_c uuid;
  v_res jsonb; v_new_batch uuid; v_old_batch uuid;
  v_cur int; v_super int; v_active_meal numeric; v_active_protein numeric; v_deleted int;
  v_grand numeric; v_paid numeric; v_ledger int;
begin
  select id into v_sys from public.customer where is_system_customer and display_name='Direct Customers' limit 1;
  insert into public.direct_customers (full_name, mobile_raw, mobile_normalized)
    values ('Ada Amend', '08039990001', '2348039990001') returning id into v_cust;

  -- ── Order A: released combo ×3 (1 meal line qty 3, 2 chicken per meal = 6) ──
  insert into public.order_batch (customer_id, service_day, channel) values (v_sys, current_date, 'DirectCustomer') returning id into v_ob_a;
  insert into public.order_line (order_batch_id, customer_id, service_day, meal_name_raw, quantity, match_type, order_source)
    values (v_ob_a, v_sys, current_date, 'Jollof Rice', 3, 'Direct', 'direct_customer');
  insert into public.order_protein_lines (order_line_id, protein_type, quantity, unit, source)
    select id, 'Chicken', 2, 'Pieces', 'direct' from public.order_line where order_batch_id=v_ob_a;

  insert into public.direct_orders (order_reference, direct_customer_id, service_day, fulfilment_status,
      payment_status, fulfilment_method, subtotal, grand_total, amount_paid, balance_due, order_batch_id, exploded_at)
    values ('DCO-8D-A', v_cust, current_date, 'approved_for_production', 'payment_pending', 'delivery',
      12000, 12000, 0, 12000, v_ob_a, now()) returning id into v_a;
  insert into public.direct_order_items (direct_order_id, item_type, name_snapshot, quantity, unit_price_snapshot, line_total_snapshot, revision_no, is_current)
    values (v_a, 'combo', 'Jollof Combo', 3, 4000, 12000, 1, true) returning id into v_item_a;
  insert into public.direct_order_item_components (direct_order_id, direct_order_item_id, component_type, source_kind, name_snapshot, quantity, operational_treatment)
    values (v_a, v_item_a, 'main', 'menu_item', 'Jollof Rice', 1, 'kitchen_line'),
           (v_a, v_item_a, 'protein', 'protein', 'Chicken', 2, 'protein_line');
  insert into public.direct_order_deliveries (direct_order_id, fulfilment_method, dispatch_status, packaging_status, delivery_charge_snapshot)
    values (v_a, 'delivery', 'pending', 'verified', 0);

  -- ── B: create a revision (combo ×3 → ×2). One current revision; history kept. ──
  v_res := public.create_direct_order_revision(jsonb_build_object(
    'direct_order_id', v_a, 'actor', v_actor::text, 'reason', 'Customer reduced to 2', 'production_impact', true,
    'items', jsonb_build_array(jsonb_build_object(
      'item_type','combo','name_snapshot','Jollof Combo','quantity',2,'unit_price_snapshot',4000,'line_total_snapshot',8000,
      'components', jsonb_build_array(
        jsonb_build_object('component_type','main','source_kind','menu_item','name_snapshot','Jollof Rice','quantity',1,'operational_treatment','kitchen_line'),
        jsonb_build_object('component_type','protein','source_kind','protein','name_snapshot','Chicken','quantity',2,'operational_treatment','protein_line'))))));
  if (v_res->>'regeneration_required')::boolean is not true then raise exception 'FAIL: exploded amendment did not set regeneration_required'; end if;

  select count(*) into v_cur from public.direct_order_items where direct_order_id=v_a and is_current;
  if v_cur <> 1 then raise exception 'FAIL: expected 1 current item, got %', v_cur; end if;
  select count(*) into v_super from public.direct_order_items where direct_order_id=v_a and not is_current and superseded_at is not null;
  if v_super < 1 then raise exception 'FAIL: original item not superseded/preserved'; end if;
  perform 1 from public.direct_order_items where direct_order_id=v_a and is_current and revision_no=2;
  if not found then raise exception 'FAIL: revision_no not incremented to 2'; end if;

  select grand_total into v_grand from public.direct_orders where id=v_a;
  if v_grand <> 8000 then raise exception 'FAIL: grand_total not recalculated (got %)', v_grand; end if;

  -- ── Regeneration: soft-delete old lines, new batch, counted once ─────────────
  -- Packaging was 'verified' → production_impact reset it to 'pending'.
  perform 1 from public.direct_order_deliveries where direct_order_id=v_a and packaging_status='pending';
  if not found then raise exception 'FAIL: packaging not reset for re-verification'; end if;

  v_old_batch := v_ob_a;
  v_res := public.regenerate_direct_order_production(v_a,
    jsonb_build_object('orderLines', jsonb_build_array(jsonb_build_object(
      'ref','L1','mealNameRaw','Jollof Rice','quantity',2,
      'proteinLines', jsonb_build_array(jsonb_build_object('componentId', gen_random_uuid()::text,'proteinType','Chicken','quantityPerMeal',2)))),
      'componentLinks', jsonb_build_array()),
    v_actor);
  v_new_batch := (v_res->>'new_batch_id')::uuid;
  if v_new_batch is null or v_new_batch = v_old_batch then raise exception 'FAIL: no new batch created'; end if;

  -- old lines soft-deleted
  select count(*) into v_deleted from public.order_line where order_batch_id=v_old_batch and deleted_at is not null;
  if v_deleted < 1 then raise exception 'FAIL: old lines not soft-deleted'; end if;
  -- order repointed, regeneration cleared
  perform 1 from public.direct_orders where id=v_a and order_batch_id=v_new_batch and regeneration_required=false;
  if not found then raise exception 'FAIL: order not repointed / regeneration not cleared'; end if;

  -- Quantity integrity: ACTIVE (deleted_at null) meal lines + protein totals count
  -- ONCE (new only). Scoped to THIS order's current+prior batches so the assertion
  -- is robust to any other orders sharing the meal name on the same day.
  select coalesce(sum(quantity),0) into v_active_meal from public.order_line
    where order_batch_id in (v_new_batch, v_old_batch) and deleted_at is null and meal_name_raw='Jollof Rice';
  if v_active_meal <> 2 then raise exception 'FAIL: active meal qty should be 2, got % (double count?)', v_active_meal; end if;
  select coalesce(sum(pl.quantity * ol.quantity),0) into v_active_protein
    from public.order_protein_lines pl join public.order_line ol on ol.id=pl.order_line_id
    where ol.order_batch_id in (v_new_batch, v_old_batch) and ol.deleted_at is null;
  if v_active_protein <> 4 then raise exception 'FAIL: active protein total should be 4 (2×2), got %', v_active_protein; end if;

  -- Idempotent regeneration (regeneration_required already false).
  v_res := public.regenerate_direct_order_production(v_a, jsonb_build_object('orderLines', jsonb_build_array()), v_actor);
  if (v_res->>'already_current')::boolean is not true then raise exception 'FAIL: regeneration not idempotent'; end if;

  -- ── Overpayment flag: pay 10000 on the (now 8000) order → finance review ─────
  insert into public.direct_order_payments (direct_order_id, txn_type, amount, payment_method, recorded_by)
    values (v_a, 'payment', 10000, 'cash', v_actor);
  v_res := public.create_direct_order_revision(jsonb_build_object('direct_order_id', v_a, 'actor', v_actor::text,
    'reason','trigger recalc', 'production_impact', false,
    'items', jsonb_build_array(jsonb_build_object('item_type','combo','name_snapshot','Jollof Combo','quantity',2,
      'unit_price_snapshot',4000,'line_total_snapshot',8000,'components', jsonb_build_array()))));
  if (v_res->>'payment_impact') <> 'overpayment' then raise exception 'FAIL: overpayment not detected (%)', v_res->>'payment_impact'; end if;
  perform 1 from public.direct_orders where id=v_a and finance_review_required=true;
  if not found then raise exception 'FAIL: finance review not flagged for overpayment'; end if;

  -- ── Pre-release cancellation (order B, paid) — ledger unchanged, finance flag ─
  insert into public.direct_orders (order_reference, direct_customer_id, service_day, fulfilment_status,
      payment_status, fulfilment_method, subtotal, grand_total, amount_paid, balance_due)
    values ('DCO-8D-B', v_cust, current_date, 'confirmed', 'paid', 'pickup', 5000, 5000, 5000, 0) returning id into v_b;
  insert into public.direct_order_payments (direct_order_id, txn_type, amount, payment_method, recorded_by)
    values (v_b, 'payment', 5000, 'cash', v_actor);
  select count(*) into v_ledger from public.direct_order_payments where direct_order_id=v_b;
  v_res := public.cancel_direct_order(v_b, v_actor, 'Customer changed mind', false);
  perform 1 from public.direct_orders where id=v_b and fulfilment_status='cancelled' and finance_review_required=true;
  if not found then raise exception 'FAIL: pre-release paid cancel not flagged'; end if;
  if (select count(*) from public.direct_order_payments where direct_order_id=v_b) <> v_ledger then
    raise exception 'FAIL: cancellation altered the payment ledger'; end if;
  -- idempotent
  if (public.cancel_direct_order(v_b, v_actor, 'again', false)->>'idempotent')::boolean is not true then
    raise exception 'FAIL: cancellation not idempotent'; end if;

  -- ── Post-release cancellation (order C) requires elevated; soft-deletes lines ─
  insert into public.order_batch (customer_id, service_day, channel) values (v_sys, current_date, 'DirectCustomer') returning id into v_ob_c;
  insert into public.order_line (order_batch_id, customer_id, service_day, meal_name_raw, quantity, match_type, order_source)
    values (v_ob_c, v_sys, current_date, 'Egusi', 5, 'Direct', 'direct_customer');
  insert into public.direct_orders (order_reference, direct_customer_id, service_day, fulfilment_status,
      payment_status, fulfilment_method, subtotal, grand_total, amount_paid, balance_due, order_batch_id, exploded_at)
    values ('DCO-8D-C', v_cust, current_date, 'approved_for_production', 'payment_pending', 'delivery',
      5000, 5000, 0, 5000, v_ob_c, now()) returning id into v_c;
  insert into public.direct_order_deliveries (direct_order_id, fulfilment_method, dispatch_status, packaging_status, delivery_charge_snapshot)
    values (v_c, 'delivery', 'pending', 'verified', 0);

  begin
    perform public.cancel_direct_order(v_c, v_actor, 'no elevated', false);
    raise exception 'FAIL: post-release cancel allowed without elevation';
  exception when check_violation then null; end;

  v_res := public.cancel_direct_order(v_c, v_actor, 'Kitchen error', true);
  if (v_res->>'soft_deleted_lines')::int < 1 then raise exception 'FAIL: post-release cancel did not soft-delete lines'; end if;
  select coalesce(sum(quantity),0) into v_active_meal from public.order_line
    where order_batch_id=v_ob_c and deleted_at is null;
  if v_active_meal <> 0 then raise exception 'FAIL: cancelled order still counts in active production (%)', v_active_meal; end if;

  raise notice 'ALL 8D SMOKE ASSERTIONS PASSED';
end $$;

rollback;
