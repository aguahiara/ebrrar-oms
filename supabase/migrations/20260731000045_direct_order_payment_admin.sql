-- 045 — Direct Customer Ordering: manual payment administration (Activity 8A).
--
-- Adds ledger support columns + integrity indexes to direct_order_payments and
-- the trusted transactional functions that keep direct_orders.{amount_paid,
-- balance_due,payment_status} reconciled with the ledger. Also extends the
-- production-release function with an audited unpaid-release OVERRIDE (payment
-- and production remain separate; override never marks an order paid).
--
-- The ledger is authoritative and IMMUTABLE: corrections are made by inserting a
-- linked 'reversal' row, never by editing/deleting. All functions are SECURITY
-- DEFINER with a pinned search_path; EXECUTE is revoked from PUBLIC/anon/
-- authenticated and granted only to service_role. Additive; does not rewrite
-- migrations 031–044. Mirrored byte-identically under sql/ + supabase/migrations/.

-- ─── 1. Ledger support columns ───────────────────────────────────────────────
alter table public.direct_order_payments add column if not exists idempotency_key   text;
alter table public.direct_order_payments add column if not exists payer_name        text;
alter table public.direct_order_payments add column if not exists receiving_account text;
-- who/when a payment was reversed is derivable from the linked reversal row.

-- One ledger row per idempotency key (double-submit safe).
create unique index if not exists idx_direct_payments_idempotency
  on public.direct_order_payments (idempotency_key) where idempotency_key is not null;
-- A payment may be reversed at most once (also serialises concurrent reversals).
create unique index if not exists idx_direct_payments_one_reversal
  on public.direct_order_payments (reverses_payment_id)
  where txn_type = 'reversal' and reverses_payment_id is not null;
-- Same transaction reference cannot be recorded twice as a payment on one order.
create unique index if not exists idx_direct_payments_unique_ref
  on public.direct_order_payments (direct_order_id, lower(reference))
  where reference is not null and txn_type = 'payment';

-- ─── 2. Recalculate header totals from the ledger (order already locked) ──────
create or replace function public._recalc_direct_order_payment(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_grand numeric(12,2);
  v_paid  numeric(12,2);
  v_bal   numeric(12,2);
  v_status text;
begin
  select grand_total into v_grand from public.direct_orders where id = p_order_id;

  -- amount_paid = Σ(payment + adjustment) − Σ(refund + reversal)
  select coalesce(sum(case when txn_type in ('payment','adjustment') then amount
                           when txn_type in ('refund','reversal') then -amount else 0 end), 0)
    into v_paid
  from public.direct_order_payments where direct_order_id = p_order_id;

  v_bal := round(v_grand - v_paid, 2);
  if v_paid <= 0.005 then
    v_status := 'payment_pending';
  elsif v_paid + 0.005 < v_grand then
    v_status := 'partially_paid';
  else
    v_status := 'paid';
  end if;

  update public.direct_orders
     set amount_paid = v_paid, balance_due = v_bal,
         payment_status = v_status, updated_at = now()
   where id = p_order_id;

  return jsonb_build_object('amount_paid', v_paid, 'balance_due', v_bal, 'payment_status', v_status);
end;
$$;

-- ─── 3. Record a manual payment (atomic, locked, idempotent) ─────────────────
create or replace function public.record_direct_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id uuid := (p->>'direct_order_id')::uuid;
  v_amount   numeric(12,2) := round((p->>'amount')::numeric, 2);
  v_key      text := nullif(p->>'idempotency_key', '');
  v_ref      text := nullif(p->>'reference', '');
  v_grand    numeric(12,2);
  v_paid     numeric(12,2);
  v_bal      numeric(12,2);
  v_status   text;
  v_pay_id   uuid;
  v_existing record;
  v_totals   jsonb;
begin
  -- Idempotency pre-check.
  if v_key is not null then
    select id into v_existing from public.direct_order_payments where idempotency_key = v_key;
    if found then
      select amount_paid, balance_due, payment_status into v_paid, v_bal, v_status
        from public.direct_orders where id = v_order_id;
      return jsonb_build_object('payment_id', v_existing.id, 'idempotent', true,
        'amount_paid', v_paid, 'balance_due', v_bal, 'payment_status', v_status);
    end if;
  end if;

  -- Lock the order; validate.
  select grand_total, amount_paid into v_grand, v_paid
    from public.direct_orders where id = v_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'no_data_found';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'Payment amount must be greater than zero' using errcode = 'check_violation';
  end if;

  -- Overpayment guard (never silently clamp).
  v_bal := round(v_grand - v_paid, 2);
  if v_amount > v_bal + 0.005 then
    raise exception 'Payment of % exceeds the outstanding balance of %', v_amount, v_bal
      using errcode = 'check_violation';
  end if;

  -- Duplicate transaction reference on the same order.
  if v_ref is not null and exists (
    select 1 from public.direct_order_payments
     where direct_order_id = v_order_id and txn_type = 'payment' and lower(reference) = lower(v_ref)
  ) then
    raise exception 'A payment with reference "%" already exists on this order', v_ref
      using errcode = 'unique_violation';
  end if;

  insert into public.direct_order_payments (
    direct_order_id, txn_type, amount, currency, payment_date, payment_method,
    reference, payer_name, receiving_account, notes, evidence_ref,
    idempotency_key, recorded_by
  ) values (
    v_order_id, 'payment', v_amount, coalesce(nullif(p->>'currency',''),'NGN'),
    coalesce((p->>'payment_date')::date, current_date), p->>'payment_method',
    v_ref, nullif(p->>'payer_name',''), nullif(p->>'receiving_account',''),
    nullif(p->>'notes',''), nullif(p->>'evidence_ref',''),
    v_key, (p->>'recorded_by')::uuid
  )
  returning id into v_pay_id;

  v_totals := public._recalc_direct_order_payment(v_order_id);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (v_order_id, 'payment', null, v_totals->>'payment_status',
     'Payment recorded', 'Payment '||v_pay_id||' of '||v_amount, (p->>'recorded_by')::uuid);

  return jsonb_build_object('payment_id', v_pay_id, 'idempotent', false) || v_totals;
end;
$$;

-- ─── 4. Reverse a payment (immutable; original untouched; single reversal) ────
create or replace function public.reverse_direct_payment(
  p_payment_id uuid, p_reason text, p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_orig   record;
  v_rev_id uuid;
  v_totals jsonb;
begin
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reversal reason is required' using errcode = 'check_violation';
  end if;

  select * into v_orig from public.direct_order_payments where id = p_payment_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'no_data_found';
  end if;
  if v_orig.txn_type <> 'payment' then
    raise exception 'Only a payment may be reversed' using errcode = 'check_violation';
  end if;

  -- Lock the order to serialise recalculation.
  perform 1 from public.direct_orders where id = v_orig.direct_order_id for update;

  -- Insert the reversal; the partial unique index enforces at-most-one reversal
  -- and makes concurrent reversal attempts collide (only one wins).
  begin
    insert into public.direct_order_payments (
      direct_order_id, txn_type, amount, currency, payment_date, payment_method,
      reference, notes, reverses_payment_id, recorded_by
    ) values (
      v_orig.direct_order_id, 'reversal', v_orig.amount, v_orig.currency, current_date,
      v_orig.payment_method, v_orig.reference, p_reason, p_payment_id, p_actor
    )
    returning id into v_rev_id;
  exception when unique_violation then
    raise exception 'This payment has already been reversed' using errcode = 'unique_violation';
  end;

  v_totals := public._recalc_direct_order_payment(v_orig.direct_order_id);

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
  values
    (v_orig.direct_order_id, 'payment', null, v_totals->>'payment_status',
     'Payment reversed', 'Reversal '||v_rev_id||' of payment '||p_payment_id||': '||p_reason, p_actor);

  return jsonb_build_object('reversal_id', v_rev_id, 'reversed_payment_id', p_payment_id) || v_totals;
end;
$$;

-- ─── 5. Release with audited unpaid-payment override (payment ≠ production) ───
-- Extends migration 043: pending/partially-paid orders require an explicit,
-- audited override to release. Override NEVER marks the order paid. Idempotency
-- (already-exploded → existing batch) is unchanged and checked first.
drop function if exists public.release_direct_order(uuid, jsonb, uuid);
create or replace function public.release_direct_order(
  p_direct_order_id uuid, p_plan jsonb, p_actor uuid,
  p_payment_override boolean default false, p_override_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order        record;
  v_customer     record;
  v_sys_customer uuid;
  v_batch_id     uuid;
  v_line         jsonb;
  v_line_id      uuid;
  v_pl           jsonb;
  v_pl_id        uuid;
  v_link         jsonb;
  v_line_map     jsonb := '{}'::jsonb;
  v_protein_map  jsonb := '{}'::jsonb;
  v_line_count   int := 0;
  v_protein_count int := 0;
begin
  select * into v_order from public.direct_orders where id = p_direct_order_id for update;
  if not found then
    raise exception 'Direct order % not found', p_direct_order_id using errcode = 'no_data_found';
  end if;

  -- Idempotent: already exploded → return existing batch (unchanged from 043).
  if v_order.exploded_at is not null or v_order.order_batch_id is not null then
    return jsonb_build_object(
      'order_batch_id', v_order.order_batch_id, 'already_released', true,
      'order_line_count', (select count(*) from public.order_line where order_batch_id = v_order.order_batch_id),
      'protein_line_count', (select count(*) from public.order_protein_lines opl
                               join public.order_line ol on ol.id = opl.order_line_id
                              where ol.order_batch_id = v_order.order_batch_id));
  end if;

  if v_order.fulfilment_status not in ('submitted', 'under_review', 'confirmed') then
    raise exception 'Order % cannot be released from status %', v_order.order_reference, v_order.fulfilment_status
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.direct_order_items where direct_order_id = p_direct_order_id and is_current) then
    raise exception 'Order % has no current items to release', v_order.order_reference using errcode = 'check_violation';
  end if;

  select id into v_sys_customer from public.customer
   where is_system_customer and display_name = 'Direct Customers' limit 1;
  if v_sys_customer is null then
    raise exception 'Direct Customers system customer is not configured' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.portion_profiles where customer_id = v_sys_customer and status = 'Active') then
    raise exception 'Direct Customers portion profile is not Active' using errcode = 'check_violation';
  end if;

  -- Payment gate: pending / partially paid require an explicit audited override.
  if v_order.payment_status in ('payment_pending', 'partially_paid') and coalesce(p_payment_override, false) is not true then
    raise exception 'Order % is % — an authorised unpaid-release override is required', v_order.order_reference, v_order.payment_status
      using errcode = 'check_violation';
  end if;
  if v_order.payment_status in ('payment_pending', 'partially_paid') and coalesce(p_payment_override, false) is true
     and (p_override_reason is null or btrim(p_override_reason) = '') then
    raise exception 'An override reason is required to release an unpaid order' using errcode = 'check_violation';
  end if;

  select full_name, mobile_normalized into v_customer from public.direct_customers where id = v_order.direct_customer_id;

  insert into public.order_batch (
    customer_id, service_day, channel, source_filename,
    created_by, batch_notes, contact_name, contact_phone, pickup_delivery
  ) values (
    v_sys_customer, v_order.service_day, 'DirectCustomer', null, p_actor,
    'Direct order ' || v_order.order_reference,
    coalesce(v_customer.full_name, 'Direct Customer'), v_customer.mobile_normalized, v_order.fulfilment_method
  ) returning id into v_batch_id;

  for v_line in select * from jsonb_array_elements(coalesce(p_plan->'orderLines', '[]'::jsonb)) loop
    insert into public.order_line (
      order_batch_id, customer_id, service_day, menu_item_id, meal_name_raw,
      employee_ref, quantity, match_type, order_source, side_name, line_notes
    ) values (
      v_batch_id, v_sys_customer, v_order.service_day, (v_line->>'menuItemId')::uuid,
      coalesce(v_line->>'mealNameRaw', ''), null, coalesce((v_line->>'quantity')::int, 1),
      'Direct', 'direct_customer', nullif(v_line->>'sideName', ''), nullif(v_line->>'lineNote', '')
    ) returning id into v_line_id;
    v_line_count := v_line_count + 1;
    v_line_map := v_line_map || jsonb_build_object(v_line->>'ref', v_line_id::text);

    for v_pl in select * from jsonb_array_elements(coalesce(v_line->'proteinLines', '[]'::jsonb)) loop
      insert into public.order_protein_lines (
        order_line_id, protein_type, quantity, unit, cut, size, subtype, is_from_default, source
      ) values (
        v_line_id, v_pl->>'proteinType', coalesce((v_pl->>'quantityPerMeal')::numeric, 1), 'Pieces',
        nullif(v_pl->>'cut', ''), nullif(v_pl->>'size', ''), nullif(v_pl->>'subtype', ''), false, 'direct'
      ) returning id into v_pl_id;
      v_protein_count := v_protein_count + 1;
      v_protein_map := v_protein_map || jsonb_build_object(v_pl->>'componentId', v_pl_id::text);
    end loop;
  end loop;

  for v_link in select * from jsonb_array_elements(coalesce(p_plan->'componentLinks', '[]'::jsonb)) loop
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

  update public.direct_orders set
    order_batch_id = v_batch_id, exploded_at = now(),
    fulfilment_status = 'approved_for_production', approved_at = now(), approved_by = p_actor,
    regeneration_required = false, regeneration_reason = null, updated_at = now(), updated_by = p_actor
  where id = p_direct_order_id;

  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_direct_order_id, 'fulfilment', v_order.fulfilment_status, 'approved_for_production', 'Approved & released to production', p_actor),
    (p_direct_order_id, 'release', null, 'released', 'Exploded to order_batch ' || v_batch_id, p_actor);

  -- Audit the unpaid-release override (does NOT change payment_status).
  if v_order.payment_status in ('payment_pending', 'partially_paid') and coalesce(p_payment_override, false) is true then
    insert into public.direct_order_status_history
      (direct_order_id, status_domain, from_status, to_status, reason, notes, changed_by)
    values
      (p_direct_order_id, 'payment', v_order.payment_status, v_order.payment_status,
       'Unpaid-release override', p_override_reason, p_actor);
  end if;

  return jsonb_build_object('order_batch_id', v_batch_id, 'already_released', false,
    'order_line_count', v_line_count, 'protein_line_count', v_protein_count);
end;
$$;

-- ─── 6. Lock down EXECUTE to service_role only ───────────────────────────────
revoke all on function public._recalc_direct_order_payment(uuid) from public;
revoke all on function public.record_direct_payment(jsonb) from public;
revoke all on function public.reverse_direct_payment(uuid, text, uuid) from public;
revoke all on function public.release_direct_order(uuid, jsonb, uuid, boolean, text) from public;
grant execute on function public._recalc_direct_order_payment(uuid) to service_role;
grant execute on function public.record_direct_payment(jsonb) to service_role;
grant execute on function public.reverse_direct_payment(uuid, text, uuid) to service_role;
grant execute on function public.release_direct_order(uuid, jsonb, uuid, boolean, text) to service_role;

comment on function public.record_direct_payment(jsonb) is
  'Record a manual direct-order payment atomically (locked, idempotent, '
  'overpayment- and duplicate-reference-guarded) and reconcile header totals. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';
comment on function public.reverse_direct_payment(uuid, text, uuid) is
  'Reverse a direct-order payment via an immutable linked reversal row (reason '
  'mandatory, at most one reversal, concurrency-safe) and reconcile totals. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';
