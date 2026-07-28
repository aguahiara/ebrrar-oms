-- 041 — Direct Customer Ordering: public order submission + link-update semantics.
--
-- (a) Replaces update_ordering_link_config with PRESENCE-based updates so an
--     admin can deliberately CLEAR an optional field (send the key with null)
--     rather than only ever setting it (the previous coalesce semantics could
--     not clear a field). A key absent from p_link is left unchanged.
-- (b) Adds create_public_direct_order: the single atomic, idempotent write used
--     by the server-only public submission API. Inputs are already validated and
--     priced server-side; the function only persists them. It does NOT create
--     order_batch / order_line — operational explosion is a later activity.
--
-- Both are SECURITY DEFINER with a pinned search_path; EXECUTE is revoked from
-- PUBLIC/anon/authenticated and granted only to service_role. Additive and
-- idempotent. Does NOT modify migrations 031–040.

-- ─── (a) Presence-based ordering-link update ─────────────────────────────────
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
    name              = case when p_link ? 'name'                 then coalesce(p_link->>'name', l.name) else l.name end,
    location          = case when p_link ? 'location'             then p_link->>'location' else l.location end,
    service_date_from = case when p_link ? 'service_date_from'    then (p_link->>'service_date_from')::date else l.service_date_from end,
    service_date_to   = case when p_link ? 'service_date_to'      then (p_link->>'service_date_to')::date else l.service_date_to end,
    retail_price_list_id = case when p_link ? 'retail_price_list_id' then (p_link->>'retail_price_list_id')::uuid else l.retail_price_list_id end,
    ordering_cutoff   = case when p_link ? 'ordering_cutoff'      then (p_link->>'ordering_cutoff')::timestamptz else l.ordering_cutoff end,
    expires_at        = case when p_link ? 'expires_at'           then (p_link->>'expires_at')::timestamptz else l.expires_at end,
    daily_order_limit = case when p_link ? 'daily_order_limit'    then (p_link->>'daily_order_limit')::int else l.daily_order_limit end,
    total_order_limit = case when p_link ? 'total_order_limit'    then (p_link->>'total_order_limit')::int else l.total_order_limit end,
    updated_at        = now(),
    updated_by        = case when p_link ? 'updated_by'           then (p_link->>'updated_by')::uuid else l.updated_by end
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

-- ─── (b) Atomic, idempotent public order submission ──────────────────────────
-- p_order: header fields (server-validated + priced). p_items: array of items,
-- each with a 'components' array. p_delivery: optional delivery record.
-- Returns { order_id, order_reference, idempotent } as jsonb.
create or replace function public.create_public_direct_order(
  p_order jsonb, p_items jsonb, p_delivery jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_key      text := nullif(p_order->>'idempotency_key', '');
  v_order_id uuid;
  v_ref      text;
  v_item     jsonb;
  v_item_id  uuid;
  v_existing record;
begin
  -- 1. Idempotency pre-check: an existing order for this key is returned as-is.
  if v_key is not null then
    select id, order_reference into v_existing from public.direct_orders where idempotency_key = v_key;
    if found then
      return jsonb_build_object('order_id', v_existing.id, 'order_reference', v_existing.order_reference, 'idempotent', true);
    end if;
  end if;

  -- 2. Reference generation + header insert, race-protected. On a concurrent
  --    duplicate the whole sub-block (incl. the reference counter) rolls back
  --    and the winning order is returned — no gap, no partial order.
  begin
    v_ref := public.next_direct_order_reference((p_order->>'service_day')::date);
    insert into public.direct_orders (
      order_reference, direct_customer_id, direct_order_link_id, service_day,
      menu_version_id, retail_price_list_id, fulfilment_status, payment_status,
      fulfilment_method, currency, subtotal, discount_total, discount_reason,
      delivery_charge, tax_rate_snapshot, tax_total, grand_total, amount_paid,
      balance_due, pricing_snapshot, idempotency_key, request_ip,
      request_user_agent, customer_notes, submitted_at
    ) values (
      v_ref,
      (p_order->>'direct_customer_id')::uuid,
      (p_order->>'direct_order_link_id')::uuid,
      (p_order->>'service_day')::date,
      (p_order->>'menu_version_id')::uuid,
      (p_order->>'retail_price_list_id')::uuid,
      'submitted',
      coalesce(nullif(p_order->>'payment_status',''), 'payment_pending'),
      p_order->>'fulfilment_method',
      coalesce(nullif(p_order->>'currency',''), 'NGN'),
      coalesce((p_order->>'subtotal')::numeric, 0),
      coalesce((p_order->>'discount_total')::numeric, 0),
      p_order->>'discount_reason',
      coalesce((p_order->>'delivery_charge')::numeric, 0),
      coalesce((p_order->>'tax_rate_snapshot')::numeric, 0),
      coalesce((p_order->>'tax_total')::numeric, 0),
      coalesce((p_order->>'grand_total')::numeric, 0),
      0,
      coalesce((p_order->>'grand_total')::numeric, 0),
      p_order->'pricing_snapshot',
      v_key,
      p_order->>'request_ip',
      p_order->>'request_user_agent',
      p_order->>'customer_notes',
      now()
    )
    returning id into v_order_id;
  exception when unique_violation then
    if v_key is not null then
      select id, order_reference into v_existing from public.direct_orders where idempotency_key = v_key;
      if found then
        return jsonb_build_object('order_id', v_existing.id, 'order_reference', v_existing.order_reference, 'idempotent', true);
      end if;
    end if;
    raise;
  end;

  -- 3. Items + their components.
  for v_item in select * from jsonb_array_elements(p_items) loop
    insert into public.direct_order_items (
      direct_order_id, item_type, direct_combo_id, name_snapshot, description_snapshot,
      image_ref_snapshot, quantity, unit_price_snapshot, line_total_snapshot,
      price_source, currency, revision_no, is_current, sort_order
    ) values (
      v_order_id,
      v_item->>'item_type',
      (v_item->>'direct_combo_id')::uuid,
      v_item->>'name_snapshot',
      v_item->>'description_snapshot',
      v_item->>'image_ref_snapshot',
      coalesce((v_item->>'quantity')::int, 1),
      coalesce((v_item->>'unit_price_snapshot')::numeric, 0),
      coalesce((v_item->>'line_total_snapshot')::numeric, 0),
      coalesce(nullif(v_item->>'price_source',''), 'component_sum'),
      coalesce(nullif(v_item->>'currency',''), 'NGN'),
      1, true,
      coalesce((v_item->>'sort_order')::int, 0)
    )
    returning id into v_item_id;

    insert into public.direct_order_item_components (
      direct_order_id, direct_order_item_id, component_type, source_kind,
      menu_item_id, menu_component_id, name_snapshot, quantity, cut, size, subtype,
      unit_price_snapshot, line_total_snapshot, retail_price_id, is_priced,
      operational_treatment, sort_order
    )
    select
      v_order_id, v_item_id,
      c->>'component_type',
      c->>'source_kind',
      (c->>'menu_item_id')::uuid,
      (c->>'menu_component_id')::uuid,
      c->>'name_snapshot',
      coalesce((c->>'quantity')::numeric, 1),
      nullif(c->>'cut',''), nullif(c->>'size',''), nullif(c->>'subtype',''),
      coalesce((c->>'unit_price_snapshot')::numeric, 0),
      coalesce((c->>'line_total_snapshot')::numeric, 0),
      (c->>'retail_price_id')::uuid,
      coalesce((c->>'is_priced')::boolean, true),
      coalesce(nullif(c->>'operational_treatment',''), 'kitchen_line'),
      coalesce((c->>'sort_order')::int, 0)
    from jsonb_array_elements(v_item->'components') c;
  end loop;

  -- 4. Delivery record (delivery orders only).
  if p_delivery is not null and jsonb_typeof(p_delivery) = 'object' then
    insert into public.direct_order_deliveries (
      direct_order_id, fulfilment_method, delivery_zone_id, address, landmark,
      delivery_instructions, dispatch_status, delivery_charge_snapshot
    ) values (
      v_order_id,
      p_delivery->>'fulfilment_method',
      (p_delivery->>'delivery_zone_id')::uuid,
      p_delivery->>'address',
      p_delivery->>'landmark',
      p_delivery->>'delivery_instructions',
      'pending',
      coalesce((p_delivery->>'delivery_charge_snapshot')::numeric, 0)
    );
  end if;

  -- 5. Initial status-history record (append-only audit).
  insert into public.direct_order_status_history (direct_order_id, status_domain, from_status, to_status, reason)
  values (v_order_id, 'fulfilment', null, 'submitted', 'Public submission');

  return jsonb_build_object('order_id', v_order_id, 'order_reference', v_ref, 'idempotent', false);
end;
$$;

comment on function public.create_public_direct_order(jsonb, jsonb, jsonb) is
  'Atomically persist a server-validated, server-priced public direct order '
  '(header + items + components + delivery + initial status history). '
  'Idempotent by direct_orders.idempotency_key. Does NOT create order_batch / '
  'order_line. SECURITY DEFINER; EXECUTE limited to service_role.';

revoke all on function public.create_public_direct_order(jsonb, jsonb, jsonb) from public;
grant execute on function public.create_public_direct_order(jsonb, jsonb, jsonb) to service_role;
