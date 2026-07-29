-- 043 — Direct Customer Ordering: transactional production release (explosion).
--
-- Converts an approved direct order's immutable component snapshot into the
-- EXISTING OMS production records (order_batch / order_line / order_protein_lines)
-- and links them back through direct_order_component_lines. The operational PLAN
-- is computed by the pure, unit-tested TypeScript planner (lib/combos.ts
-- planExplosion) and passed in as p_plan; this function only PERSISTS it — one
-- atomic, idempotent, lock-guarded transaction. Nothing here re-derives combo
-- contents or prices: the submitted snapshot is authoritative.
--
-- Security posture mirrors create_public_direct_order (migration 041):
-- SECURITY DEFINER, pinned search_path, EXECUTE revoked from PUBLIC/anon/
-- authenticated and granted only to service_role. Additive; does not modify
-- migrations 031–042.
--
-- p_plan shape (from planExplosion, JSON):
--   { "orderLines": [ { "ref", "directOrderItemId", "menuItemId", "mealNameRaw",
--                       "lineNote", "sideName", "swallowName", "quantity",
--                       "proteinLines": [ { "componentId","proteinType",
--                         "quantityPerMeal","cut","size","subtype" } ] } ],
--     "componentLinks": [ { "componentId","target","orderLineRef","linkRole" } ] }
--   (addonSummary is informational only — drinks / non-kitchen extras create no
--    order_line and are preserved in the commercial snapshot.)

create or replace function public.release_direct_order(
  p_direct_order_id uuid, p_plan jsonb, p_actor uuid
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
  v_line_map     jsonb := '{}'::jsonb;  -- plan line ref  -> order_line.id
  v_protein_map  jsonb := '{}'::jsonb;  -- componentId    -> order_protein_lines.id
  v_line_count   int := 0;
  v_protein_count int := 0;
begin
  -- 1. Lock the direct order against concurrent release.
  select * into v_order from public.direct_orders
   where id = p_direct_order_id
   for update;
  if not found then
    raise exception 'Direct order % not found', p_direct_order_id
      using errcode = 'no_data_found';
  end if;

  -- 2. Idempotency: already exploded → return the existing batch unchanged.
  if v_order.exploded_at is not null or v_order.order_batch_id is not null then
    return jsonb_build_object(
      'order_batch_id', v_order.order_batch_id,
      'already_released', true,
      'order_line_count', (select count(*) from public.order_line
                             where order_batch_id = v_order.order_batch_id),
      'protein_line_count', (select count(*) from public.order_protein_lines opl
                               join public.order_line ol on ol.id = opl.order_line_id
                              where ol.order_batch_id = v_order.order_batch_id)
    );
  end if;

  -- 3. Re-check release preconditions under the lock.
  if v_order.fulfilment_status not in ('submitted', 'under_review', 'confirmed') then
    raise exception 'Order % cannot be released from status %',
      v_order.order_reference, v_order.fulfilment_status
      using errcode = 'check_violation';
  end if;

  if not exists (select 1 from public.direct_order_items
                  where direct_order_id = p_direct_order_id and is_current) then
    raise exception 'Order % has no current items to release', v_order.order_reference
      using errcode = 'check_violation';
  end if;

  -- Direct Customers system customer must exist and hold an ACTIVE portion
  -- profile (Draft/None blocks production release — no silent kitchen entry).
  select id into v_sys_customer from public.customer
   where is_system_customer and display_name = 'Direct Customers'
   limit 1;
  if v_sys_customer is null then
    raise exception 'Direct Customers system customer is not configured'
      using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.portion_profiles
     where customer_id = v_sys_customer and status = 'Active'
  ) then
    raise exception 'Direct Customers portion profile is not Active'
      using errcode = 'check_violation';
  end if;

  select full_name, mobile_normalized into v_customer
    from public.direct_customers where id = v_order.direct_customer_id;

  -- 4. Create the operational batch (Direct Customers customer, existing schema).
  insert into public.order_batch (
    customer_id, service_day, channel, source_filename,
    created_by, batch_notes, contact_name, contact_phone, pickup_delivery
  ) values (
    v_sys_customer, v_order.service_day, 'DirectCustomer', null,
    p_actor,
    'Direct order ' || v_order.order_reference,
    coalesce(v_customer.full_name, 'Direct Customer'),
    v_customer.mobile_normalized,
    v_order.fulfilment_method
  )
  returning id into v_batch_id;

  -- 5. Order lines from the plan. A protein-carrier line has mealNameRaw = null
  --    and is persisted with meal_name_raw = '' so the kitchen meal accumulator
  --    skips it (no false meal count) while its proteins still count.
  for v_line in select * from jsonb_array_elements(coalesce(p_plan->'orderLines', '[]'::jsonb)) loop
    insert into public.order_line (
      order_batch_id, customer_id, service_day, menu_item_id, meal_name_raw,
      employee_ref, quantity, match_type, order_source, side_name, line_notes
    ) values (
      v_batch_id, v_sys_customer, v_order.service_day,
      (v_line->>'menuItemId')::uuid,
      coalesce(v_line->>'mealNameRaw', ''),
      null,
      coalesce((v_line->>'quantity')::int, 1),
      'Direct',
      'direct_customer',
      nullif(v_line->>'sideName', ''),
      nullif(v_line->>'lineNote', '')
    )
    returning id into v_line_id;
    v_line_count := v_line_count + 1;
    v_line_map := v_line_map || jsonb_build_object(v_line->>'ref', v_line_id::text);

    -- 5a. Structured proteins on this line (order_protein_lines, source 'direct').
    for v_pl in select * from jsonb_array_elements(coalesce(v_line->'proteinLines', '[]'::jsonb)) loop
      insert into public.order_protein_lines (
        order_line_id, protein_type, quantity, unit, cut, size, subtype,
        is_from_default, source
      ) values (
        v_line_id,
        v_pl->>'proteinType',
        coalesce((v_pl->>'quantityPerMeal')::numeric, 1),
        'Pieces',
        nullif(v_pl->>'cut', ''), nullif(v_pl->>'size', ''), nullif(v_pl->>'subtype', ''),
        false, 'direct'
      )
      returning id into v_pl_id;
      v_protein_count := v_protein_count + 1;
      v_protein_map := v_protein_map || jsonb_build_object(v_pl->>'componentId', v_pl_id::text);
    end loop;
  end loop;

  -- 6. Component → operational-line links (skip add-on / unlinked: no order_line).
  for v_link in select * from jsonb_array_elements(coalesce(p_plan->'componentLinks', '[]'::jsonb)) loop
    if (v_link->>'orderLineRef') is not null and v_line_map ? (v_link->>'orderLineRef') then
      insert into public.direct_order_component_lines (
        direct_order_item_component_id, order_line_id, order_protein_line_id, link_role
      ) values (
        (v_link->>'componentId')::uuid,
        (v_line_map->>(v_link->>'orderLineRef'))::uuid,
        case when v_link->>'target' = 'protein_line'
             then (v_protein_map->>(v_link->>'componentId'))::uuid else null end,
        v_link->>'linkRole'
      );
    end if;
  end loop;

  -- 7. Mark the direct order released (authoritative markers + status).
  update public.direct_orders set
    order_batch_id        = v_batch_id,
    exploded_at           = now(),
    fulfilment_status     = 'approved_for_production',
    approved_at           = now(),
    approved_by           = p_actor,
    regeneration_required = false,
    regeneration_reason   = null,
    updated_at            = now(),
    updated_by            = p_actor
  where id = p_direct_order_id;

  -- 8. Append status history (fulfilment transition + release marker).
  insert into public.direct_order_status_history
    (direct_order_id, status_domain, from_status, to_status, reason, changed_by)
  values
    (p_direct_order_id, 'fulfilment', v_order.fulfilment_status,
     'approved_for_production', 'Approved & released to production', p_actor),
    (p_direct_order_id, 'release', null, 'released',
     'Exploded to order_batch ' || v_batch_id, p_actor);

  return jsonb_build_object(
    'order_batch_id', v_batch_id,
    'already_released', false,
    'order_line_count', v_line_count,
    'protein_line_count', v_protein_count
  );
end;
$$;

comment on function public.release_direct_order(uuid, jsonb, uuid) is
  'Atomically explode an approved direct order into order_batch / order_line / '
  'order_protein_lines (+ direct_order_component_lines linkage), set '
  'order_batch_id + exploded_at, advance fulfilment_status to '
  'approved_for_production, and append status history. Idempotent + lock-guarded '
  '(one explosion only). Plan is precomputed by lib/combos.ts planExplosion. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';

revoke all on function public.release_direct_order(uuid, jsonb, uuid) from public;
grant execute on function public.release_direct_order(uuid, jsonb, uuid) to service_role;
