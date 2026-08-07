-- 048 — Direct Customer Ordering: controlled amendments, cancellation and safe
-- production regeneration (Activity 8D).
--
-- Additive and idempotent. Does NOT rewrite migrations 031–047. It introduces:
--   • direct_order_revisions — order-level revision headers (history + diff);
--   • finance_review flags on direct_orders (paid cancellation / overpayment);
--   • trusted functions to create a revision, regenerate production, cancel an
--     order, and reconcile revision state.
--
-- Regeneration NEVER edits released order_line rows in place: it SOFT-DELETES the
-- prior direct-generated lines (order_line.deleted_at — every active-count reader
-- filters it) and explodes the new snapshot into a NEW order_batch, so old and
-- new production quantities are never counted together. Prior batches/lines are
-- preserved for audit (never hard-deleted). The payment ledger (Activity 8A) is
-- never edited; balance_due/payment_status recalculate from the ledger and the
-- new total; overpayment and paid-cancellation flag finance review (no auto-refund).
--
-- Security posture mirrors 043/045/046/047: SECURITY DEFINER, pinned search_path,
-- EXECUTE revoked from PUBLIC/anon/authenticated and granted only to service_role,
-- row locks on the direct order + active batch. Mirrored byte-identically under
-- sql/ + supabase/migrations/.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Order-level revision headers + finance-review flags
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists public.direct_order_revisions (
  id                    uuid primary key default gen_random_uuid(),
  direct_order_id       uuid not null references public.direct_orders(id) on delete cascade,
  revision_no           integer not null,
  change_kind           text not null,
  -- 'pre_release_amendment' | 'post_release_amendment' | 'cancellation' | 'regeneration'
  reason                text,
  subtotal_before       numeric(12,2),
  grand_total_before    numeric(12,2),
  subtotal_after        numeric(12,2),
  grand_total_after     numeric(12,2),
  amount_paid_snapshot  numeric(12,2),
  balance_due_after     numeric(12,2),
  payment_impact        text not null default 'none',
  -- 'none' | 'increase' | 'decrease' | 'overpayment'
  production_impact     boolean not null default false,
  packaging_impact      boolean not null default false,
  prior_batch_id        uuid,
  new_batch_id          uuid,
  items_snapshot        jsonb,
  idempotency_key       text,
  created_by            uuid,
  created_at            timestamptz not null default now(),
  constraint dor_change_kind_check check (change_kind in
    ('pre_release_amendment','post_release_amendment','cancellation','regeneration')),
  constraint dor_payment_impact_check check (payment_impact in
    ('none','increase','decrease','overpayment'))
);
create unique index if not exists idx_dor_idempotency
  on public.direct_order_revisions (idempotency_key) where idempotency_key is not null;
create index if not exists idx_dor_order on public.direct_order_revisions (direct_order_id, revision_no);

alter table public.direct_orders
  add column if not exists finance_review_required boolean not null default false,
  add column if not exists finance_review_reason   text;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Recalculate header money from the ledger + a new subtotal
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public._direct_recalc_after_amendment(
  p_order_id uuid, p_new_subtotal numeric, p_delivery_charge numeric
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_ord     record;
  v_paid    numeric(12,2);
  v_grand   numeric(12,2);
  v_bal     numeric(12,2);
  v_status  text;
  v_impact  text := 'none';
begin
  select * into v_ord from public.direct_orders where id = p_order_id;

  -- amount_paid = Σ(payment+adjustment) − Σ(refund+reversal) from the immutable ledger.
  select coalesce(sum(case when txn_type in ('payment','adjustment') then amount
                           when txn_type in ('refund','reversal') then -amount else 0 end), 0)
    into v_paid
  from public.direct_order_payments where direct_order_id = p_order_id;

  v_grand := round(p_new_subtotal - coalesce(v_ord.discount_total,0)
                   + coalesce(p_delivery_charge, v_ord.delivery_charge) + coalesce(v_ord.tax_total,0), 2);
  v_bal := round(v_grand - v_paid, 2);

  if v_paid <= 0.005 then v_status := 'payment_pending';
  elsif v_paid + 0.005 < v_grand then v_status := 'partially_paid';
  else v_status := 'paid';
  end if;

  if v_paid > v_grand + 0.005 then
    v_impact := 'overpayment';
  elsif v_grand > coalesce(v_ord.grand_total,0) + 0.005 then
    v_impact := 'increase';
  elsif v_grand + 0.005 < coalesce(v_ord.grand_total,0) then
    v_impact := 'decrease';
  end if;

  update public.direct_orders set
    subtotal = round(p_new_subtotal, 2),
    delivery_charge = coalesce(p_delivery_charge, delivery_charge),
    grand_total = v_grand,
    amount_paid = v_paid,
    balance_due = v_bal,
    payment_status = case when payment_status in ('waived','invoiced','refunded','payment_on_delivery')
                          then payment_status else v_status end,
    finance_review_required = case when v_impact = 'overpayment' then true else finance_review_required end,
    finance_review_reason = case when v_impact = 'overpayment'
                                 then 'Amount paid exceeds amended total — review for refund/adjustment'
                                 else finance_review_reason end,
    updated_at = now()
  where id = p_order_id;

  return jsonb_build_object('grand_total_before', v_ord.grand_total, 'grand_total_after', v_grand,
    'amount_paid', v_paid, 'balance_due', v_bal, 'payment_status', v_status, 'payment_impact', v_impact);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Create a new revision (full current-set replacement, immutable history)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.create_direct_order_revision(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id   uuid := (p->>'direct_order_id')::uuid;
  v_actor      uuid := nullif(p->>'actor','')::uuid;
  v_reason     text := nullif(p->>'reason','');
  v_key        text := nullif(p->>'idempotency_key','');
  v_prod_impact boolean := coalesce((p->>'production_impact')::boolean, false);
  v_deliv      numeric := nullif(p->>'delivery_charge','')::numeric;
  v_ord        record;
  v_rev_no     integer;
  v_item       jsonb;
  v_comp       jsonb;
  v_new_item   uuid;
  v_subtotal   numeric(12,2) := 0;
  v_totals     jsonb;
  v_change     text;
  v_pkg_reset  boolean := false;
  v_existing   uuid;
  v_del        record;
begin
  -- Idempotency: same amendment key → return the existing revision unchanged.
  if v_key is not null then
    select id into v_existing from public.direct_order_revisions where idempotency_key = v_key;
    if found then
      return jsonb_build_object('revision_id', v_existing, 'idempotent', true);
    end if;
  end if;

  select * into v_ord from public.direct_orders where id = v_order_id for update;
  if not found then
    raise exception 'Direct order % not found', v_order_id using errcode = 'no_data_found';
  end if;
  if v_ord.fulfilment_status in ('delivered','cancelled') then
    raise exception 'Order in status % cannot be amended', v_ord.fulfilment_status using errcode = 'check_violation';
  end if;

  -- Dispatch guard: a dispatched/collected order is blocked from ordinary amendment.
  select * into v_del from public.direct_order_deliveries where direct_order_id = v_order_id;
  if found and v_del.dispatch_status in ('dispatched','in_transit','delivered','collected') then
    raise exception 'Order has left the kitchen (%) — use the delivery-exception workflow', v_del.dispatch_status
      using errcode = 'check_violation';
  end if;

  v_change := case when v_ord.exploded_at is not null then 'post_release_amendment' else 'pre_release_amendment' end;

  -- 1. Supersede every current item (immutable — only flags change).
  select coalesce(max(revision_no),0) + 1 into v_rev_no
    from public.direct_order_items where direct_order_id = v_order_id;
  update public.direct_order_items set
    is_current = false, superseded_at = now()
  where direct_order_id = v_order_id and is_current;

  -- 2. Insert the new current item set + components (prices already scaled by caller).
  for v_item in select * from jsonb_array_elements(coalesce(p->'items','[]'::jsonb)) loop
    insert into public.direct_order_items (
      direct_order_id, item_type, direct_combo_id, name_snapshot, description_snapshot,
      image_ref_snapshot, quantity, unit_price_snapshot, line_total_snapshot, price_source,
      currency, revision_no, is_current, sort_order
    ) values (
      v_order_id, v_item->>'item_type', nullif(v_item->>'direct_combo_id','')::uuid,
      v_item->>'name_snapshot', nullif(v_item->>'description_snapshot',''),
      nullif(v_item->>'image_ref_snapshot',''), coalesce((v_item->>'quantity')::int,1),
      coalesce((v_item->>'unit_price_snapshot')::numeric,0), coalesce((v_item->>'line_total_snapshot')::numeric,0),
      coalesce(nullif(v_item->>'price_source',''),'component_sum'), coalesce(nullif(v_item->>'currency',''),'NGN'),
      v_rev_no, true, coalesce((v_item->>'sort_order')::int,0)
    ) returning id into v_new_item;
    v_subtotal := v_subtotal + coalesce((v_item->>'line_total_snapshot')::numeric,0);

    for v_comp in select * from jsonb_array_elements(coalesce(v_item->'components','[]'::jsonb)) loop
      insert into public.direct_order_item_components (
        direct_order_id, direct_order_item_id, component_type, source_kind, menu_item_id,
        menu_component_id, name_snapshot, quantity, cut, size, subtype, unit_price_snapshot,
        line_total_snapshot, retail_price_id, is_priced, operational_treatment, sort_order
      ) values (
        v_order_id, v_new_item, v_comp->>'component_type', v_comp->>'source_kind',
        nullif(v_comp->>'menu_item_id','')::uuid, nullif(v_comp->>'menu_component_id','')::uuid,
        v_comp->>'name_snapshot', coalesce((v_comp->>'quantity')::numeric,1),
        nullif(v_comp->>'cut',''), nullif(v_comp->>'size',''), nullif(v_comp->>'subtype',''),
        coalesce((v_comp->>'unit_price_snapshot')::numeric,0), coalesce((v_comp->>'line_total_snapshot')::numeric,0),
        nullif(v_comp->>'retail_price_id','')::uuid, coalesce((v_comp->>'is_priced')::boolean,true),
        coalesce(nullif(v_comp->>'operational_treatment',''),'kitchen_line'), coalesce((v_comp->>'sort_order')::int,0)
      );
    end loop;
  end loop;

  -- 3. Order-level fields (fulfilment / delivery / notes).
  update public.direct_orders set
    fulfilment_method = coalesce(nullif(p->>'fulfilment_method',''), fulfilment_method),
    customer_notes    = coalesce(p->>'customer_notes', customer_notes),
    internal_notes    = coalesce(p->>'internal_notes', internal_notes),
    regeneration_required = case when exploded_at is not null then true else regeneration_required end,
    regeneration_reason   = case when exploded_at is not null
                                 then coalesce(v_reason, 'Amended after release') else regeneration_reason end,
    updated_at = now(), updated_by = v_actor
  where id = v_order_id;

  -- Sync the delivery record's editable snapshot fields (never overwrites history).
  if v_del.id is not null then
    update public.direct_order_deliveries set
      fulfilment_method     = coalesce(nullif(p->>'fulfilment_method',''), fulfilment_method),
      delivery_zone_id      = coalesce(nullif(p->>'delivery_zone_id','')::uuid, delivery_zone_id),
      delivery_zone_snapshot = coalesce(nullif(p->>'delivery_zone_snapshot',''), delivery_zone_snapshot),
      address               = coalesce(p->>'address', address),
      delivery_instructions = coalesce(p->>'delivery_instructions', delivery_instructions),
      updated_at = now(), updated_by = v_actor
    where id = v_del.id;

    -- Packaging re-verification: a production-relevant change on an exploded order
    -- resets packaging to pending (re-verify before dispatch). History preserved.
    if v_ord.exploded_at is not null and v_prod_impact
       and v_del.packaging_status in ('packed','verified','ready_for_dispatch') then
      update public.direct_order_deliveries set packaging_status = 'pending', updated_at = now(), updated_by = v_actor
        where id = v_del.id;
      insert into public.direct_order_status_history
        (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
      values (v_order_id, 'dispatch', 'pkg:'||v_del.packaging_status, 'pkg:pending',
              'Packaging reset for re-verification after amendment', v_actor);
      v_pkg_reset := true;
    end if;
  end if;

  -- 4. Recalculate totals from the new subtotal + immutable ledger.
  v_totals := public._direct_recalc_after_amendment(v_order_id, v_subtotal, v_deliv);

  -- 5. Revision header + audit.
  insert into public.direct_order_revisions (
    direct_order_id, revision_no, change_kind, reason, subtotal_before, grand_total_before,
    subtotal_after, grand_total_after, amount_paid_snapshot, balance_due_after, payment_impact,
    production_impact, packaging_impact, prior_batch_id, items_snapshot, idempotency_key, created_by
  ) values (
    v_order_id, v_rev_no, v_change, v_reason, v_ord.subtotal, v_ord.grand_total,
    (v_totals->>'grand_total_after')::numeric - 0, (v_totals->>'grand_total_after')::numeric,
    (v_totals->>'amount_paid')::numeric, (v_totals->>'balance_due')::numeric, v_totals->>'payment_impact',
    v_prod_impact, v_pkg_reset, v_ord.order_batch_id, p->'items', v_key, v_actor
  );

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (v_order_id, 'fulfilment', 'rev:'||(v_rev_no-1), 'rev:'||v_rev_no,
     coalesce(v_reason,'Order amended'),
     'Amendment revision '||v_rev_no||'; payment_impact='||(v_totals->>'payment_impact'), v_actor);

  return jsonb_build_object(
    'revision_no', v_rev_no, 'change_kind', v_change, 'regeneration_required', (v_ord.exploded_at is not null),
    'packaging_reset', v_pkg_reset, 'idempotent', false) || v_totals;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Regenerate production from the current revision (soft-delete + new batch)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.regenerate_direct_order_production(
  p_direct_order_id uuid, p_plan jsonb, p_actor uuid,
  p_override boolean default false, p_override_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order      record;
  v_del        record;
  v_customer   record;
  v_sys        uuid;
  v_old_batch  uuid;
  v_new_batch  uuid;
  v_line jsonb; v_line_id uuid; v_pl jsonb; v_pl_id uuid; v_link jsonb;
  v_line_map   jsonb := '{}'::jsonb;
  v_protein_map jsonb := '{}'::jsonb;
  v_line_count int := 0; v_protein_count int := 0; v_soft int := 0;
begin
  select * into v_order from public.direct_orders where id = p_direct_order_id for update;
  if not found then
    raise exception 'Direct order % not found', p_direct_order_id using errcode = 'no_data_found';
  end if;

  -- Nothing to regenerate → idempotent (already reconciled).
  if v_order.exploded_at is null or v_order.order_batch_id is null then
    raise exception 'Order % has not been released; use release_direct_order', v_order.order_reference
      using errcode = 'check_violation';
  end if;
  if coalesce(v_order.regeneration_required, false) is not true then
    return jsonb_build_object('order_batch_id', v_order.order_batch_id, 'already_current', true);
  end if;

  v_old_batch := v_order.order_batch_id;
  -- Lock the active batch against concurrent regeneration/dispatch.
  perform 1 from public.order_batch where id = v_old_batch for update;

  select * into v_del from public.direct_order_deliveries where direct_order_id = p_direct_order_id;

  -- High-risk gate: packaging/dispatch already progressed → require override.
  if v_del.id is not null
     and (v_del.dispatch_status not in ('pending','assigned','ready_for_dispatch')
          or v_del.packaging_status in ('verified','ready_for_dispatch','handed_over')) then
    if coalesce(p_override, false) is not true or p_override_reason is null or btrim(p_override_reason) = '' then
      raise exception 'Order has progressed to packaging/dispatch — an authorised override with reason is required'
        using errcode = 'check_violation';
    end if;
  end if;
  if v_del.id is not null and v_del.dispatch_status in ('dispatched','in_transit','delivered','collected') then
    raise exception 'A dispatched/collected order cannot be regenerated' using errcode = 'check_violation';
  end if;

  select id into v_sys from public.customer where is_system_customer and display_name = 'Direct Customers' limit 1;
  select full_name, mobile_normalized into v_customer from public.direct_customers where id = v_order.direct_customer_id;

  -- 1. Soft-delete the prior direct-generated operational lines (excluded from all
  --    active counts via deleted_at). Protein lines ride along via their parent.
  update public.order_line set
    deleted_at = now(), deleted_by = p_actor::text,
    delete_reason = coalesce(p_override_reason, 'Regenerated after amendment'),
    deletion_source = 'direct_regeneration', deletion_scope = 'order'
  where order_batch_id = v_old_batch and deleted_at is null;
  get diagnostics v_soft = row_count;

  -- 2. New operational batch.
  insert into public.order_batch (
    customer_id, service_day, channel, source_filename, created_by, batch_notes,
    contact_name, contact_phone, pickup_delivery
  ) values (
    v_sys, v_order.service_day, 'DirectCustomer', null, p_actor,
    'Direct order ' || v_order.order_reference || ' (regenerated)',
    coalesce(v_customer.full_name,'Direct Customer'), v_customer.mobile_normalized, v_order.fulfilment_method
  ) returning id into v_new_batch;

  -- 3. Explode the new plan (identical to release_direct_order).
  for v_line in select * from jsonb_array_elements(coalesce(p_plan->'orderLines','[]'::jsonb)) loop
    insert into public.order_line (
      order_batch_id, customer_id, service_day, menu_item_id, meal_name_raw,
      employee_ref, quantity, match_type, order_source, side_name, line_notes
    ) values (
      v_new_batch, v_sys, v_order.service_day, (v_line->>'menuItemId')::uuid,
      coalesce(v_line->>'mealNameRaw',''), null, coalesce((v_line->>'quantity')::int,1),
      'Direct', 'direct_customer', nullif(v_line->>'sideName',''), nullif(v_line->>'lineNote','')
    ) returning id into v_line_id;
    v_line_count := v_line_count + 1;
    v_line_map := v_line_map || jsonb_build_object(v_line->>'ref', v_line_id::text);

    for v_pl in select * from jsonb_array_elements(coalesce(v_line->'proteinLines','[]'::jsonb)) loop
      insert into public.order_protein_lines (
        order_line_id, protein_type, quantity, unit, cut, size, subtype, is_from_default, source
      ) values (
        v_line_id, v_pl->>'proteinType', coalesce((v_pl->>'quantityPerMeal')::numeric,1), 'Pieces',
        nullif(v_pl->>'cut',''), nullif(v_pl->>'size',''), nullif(v_pl->>'subtype',''), false, 'direct'
      ) returning id into v_pl_id;
      v_protein_count := v_protein_count + 1;
      v_protein_map := v_protein_map || jsonb_build_object(v_pl->>'componentId', v_pl_id::text);
    end loop;
  end loop;

  for v_link in select * from jsonb_array_elements(coalesce(p_plan->'componentLinks','[]'::jsonb)) loop
    if (v_link->>'orderLineRef') is not null and v_line_map ? (v_link->>'orderLineRef') then
      insert into public.direct_order_component_lines (
        direct_order_item_component_id, order_line_id, order_protein_line_id, link_role
      ) values (
        (v_link->>'componentId')::uuid, (v_line_map->>(v_link->>'orderLineRef'))::uuid,
        case when v_link->>'target' = 'protein_line' then (v_protein_map->>(v_link->>'componentId'))::uuid else null end,
        v_link->>'linkRole'
      );
    end if;
  end loop;

  -- 4. Repoint the order to the new active batch; clear regeneration flag.
  update public.direct_orders set
    order_batch_id = v_new_batch, exploded_at = now(),
    regeneration_required = false, regeneration_reason = null,
    updated_at = now(), updated_by = p_actor
  where id = p_direct_order_id;

  -- 5. Supersede any saved production-quantity runs for the day (kitchen regenerates).
  update public.production_quantity_runs set status = 'Superseded'
    where service_day = v_order.service_day and status <> 'Superseded';

  -- 6. Record the new batch on the latest revision + audit history.
  update public.direct_order_revisions set new_batch_id = v_new_batch
    where id = (select id from public.direct_order_revisions where direct_order_id = p_direct_order_id
                order by created_at desc limit 1);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_direct_order_id, 'release', 'batch:'||v_old_batch, 'batch:'||v_new_batch,
     'Production regenerated', 'Soft-deleted '||v_soft||' prior line(s); new batch '||v_new_batch, p_actor);

  return jsonb_build_object('old_batch_id', v_old_batch, 'new_batch_id', v_new_batch,
    'already_current', false, 'soft_deleted_lines', v_soft,
    'order_line_count', v_line_count, 'protein_line_count', v_protein_count);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Cancellation (pre/post release; ledger untouched; no auto-refund)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.cancel_direct_order(
  p_direct_order_id uuid, p_actor uuid, p_reason text, p_elevated boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order record;
  v_del   record;
  v_soft  int := 0;
  v_finance boolean := false;
begin
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A cancellation reason is required' using errcode = 'check_violation';
  end if;

  select * into v_order from public.direct_orders where id = p_direct_order_id for update;
  if not found then
    raise exception 'Direct order % not found', p_direct_order_id using errcode = 'no_data_found';
  end if;
  if v_order.fulfilment_status = 'cancelled' then
    return jsonb_build_object('status', 'cancelled', 'idempotent', true);
  end if;

  select * into v_del from public.direct_order_deliveries where direct_order_id = p_direct_order_id;
  if v_del.id is not null and v_del.dispatch_status in ('dispatched','in_transit','delivered','collected') then
    raise exception 'A dispatched/collected order cannot be cancelled — use the delivery-exception workflow'
      using errcode = 'check_violation';
  end if;

  -- Post-release cancellation removes active production and needs elevated rights.
  if v_order.exploded_at is not null and v_order.order_batch_id is not null then
    if coalesce(p_elevated, false) is not true then
      raise exception 'Cancelling a released order requires elevated permission' using errcode = 'check_violation';
    end if;
    perform 1 from public.order_batch where id = v_order.order_batch_id for update;
    update public.order_line set
      deleted_at = now(), deleted_by = p_actor::text, delete_reason = p_reason,
      deletion_source = 'direct_cancellation', deletion_scope = 'order'
    where order_batch_id = v_order.order_batch_id and deleted_at is null;
    get diagnostics v_soft = row_count;
    update public.production_quantity_runs set status = 'Superseded'
      where service_day = v_order.service_day and status <> 'Superseded';
  end if;

  -- Flag finance review for a paid order (ledger untouched; NEVER auto-refund).
  if coalesce(v_order.amount_paid,0) > 0.005 then
    v_finance := true;
  end if;

  update public.direct_orders set
    fulfilment_status = 'cancelled',
    regeneration_required = false, regeneration_reason = null,
    finance_review_required = case when v_finance then true else finance_review_required end,
    finance_review_reason = case when v_finance
      then 'Paid order cancelled — review payment for refund/adjustment' else finance_review_reason end,
    updated_at = now(), updated_by = p_actor
  where id = p_direct_order_id;

  if v_del.id is not null and v_del.dispatch_status not in ('cancelled') then
    update public.direct_order_deliveries set dispatch_status = 'cancelled', updated_at = now(), updated_by = p_actor
      where id = v_del.id;
  end if;

  insert into public.direct_order_revisions
    (direct_order_id, revision_no, change_kind, reason, grand_total_before, grand_total_after,
     amount_paid_snapshot, payment_impact, prior_batch_id, created_by)
  values
    (p_direct_order_id,
     (select coalesce(max(revision_no),0) from public.direct_order_items where direct_order_id = p_direct_order_id),
     'cancellation', p_reason, v_order.grand_total, v_order.grand_total,
     v_order.amount_paid, case when v_finance then 'decrease' else 'none' end, v_order.order_batch_id, p_actor);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (p_direct_order_id, 'fulfilment', v_order.fulfilment_status, 'cancelled', p_reason,
     case when v_soft > 0 then 'Soft-deleted '||v_soft||' production line(s)' else 'Pre-release cancellation' end
       || case when v_finance then '; finance review flagged' else '' end, p_actor);

  return jsonb_build_object('status', 'cancelled', 'idempotent', false,
    'soft_deleted_lines', v_soft, 'finance_review_required', v_finance);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. Reconcile revision state (defensive: exactly one current revision set)
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.reconcile_direct_order_revision_state(p_direct_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_max int;
  v_fixed int := 0;
begin
  perform 1 from public.direct_orders where id = p_direct_order_id for update;
  select max(revision_no) into v_max from public.direct_order_items
    where direct_order_id = p_direct_order_id and is_current;
  if v_max is null then
    return jsonb_build_object('current_revision', null, 'fixed', 0);
  end if;
  -- Only the highest current revision stays current.
  update public.direct_order_items set is_current = false, superseded_at = coalesce(superseded_at, now())
   where direct_order_id = p_direct_order_id and is_current and revision_no < v_max;
  get diagnostics v_fixed = row_count;
  return jsonb_build_object('current_revision', v_max, 'fixed', v_fixed);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. RLS + grants (service-role-only) for the new table
-- ═══════════════════════════════════════════════════════════════════════════
do $$
begin
  execute 'alter table public.direct_order_revisions enable row level security';
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='direct_order_revisions'
                 and policyname='Service role manages direct ordering') then
    execute $f$create policy "Service role manages direct ordering" on public.direct_order_revisions
      for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role')$f$;
  end if;
  execute 'grant select, insert, update, delete on public.direct_order_revisions to service_role';
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. Lock down EXECUTE to service_role only
-- ═══════════════════════════════════════════════════════════════════════════
do $$
declare
  fn text;
  fns text[] := array[
    'public._direct_recalc_after_amendment(uuid, numeric, numeric)',
    'public.create_direct_order_revision(jsonb)',
    'public.regenerate_direct_order_production(uuid, jsonb, uuid, boolean, text)',
    'public.cancel_direct_order(uuid, uuid, text, boolean)',
    'public.reconcile_direct_order_revision_state(uuid)'
  ];
begin
  foreach fn in array fns loop
    execute format('revoke all on function %s from public;', fn);
    execute format('revoke all on function %s from anon;', fn);
    execute format('revoke all on function %s from authenticated;', fn);
    execute format('grant execute on function %s to service_role;', fn);
  end loop;
end $$;

comment on function public.regenerate_direct_order_production(uuid, jsonb, uuid, boolean, text) is
  'Atomically regenerate a released direct order: soft-delete prior direct lines '
  '(excluded from active counts via deleted_at), explode the new snapshot into a '
  'NEW order_batch, repoint order_batch_id/exploded_at, clear regeneration_required, '
  'supersede saved quantity runs. Old batch/lines preserved. Never edits the payment '
  'ledger. SECURITY DEFINER; EXECUTE limited to service_role.';
