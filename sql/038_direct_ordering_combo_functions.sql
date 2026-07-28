-- 038 — Direct Customer Ordering: transactional combo write functions.
--
-- Combo + combo-components is a multi-table write that must be atomic (no
-- partial saves). Supabase JS cannot span a transaction across multiple calls,
-- so the write is performed inside SECURITY DEFINER functions whose body is a
-- single transaction — any error rolls back the whole combo. EXECUTE is granted
-- only to service_role (the server-side client); the app layer still checks
-- manage_direct_combos before calling.
--
-- Additive and idempotent. Does NOT modify migrations 031–037.

-- create_direct_combo(combo jsonb, components jsonb) → new combo id.
-- `components` is a JSON array of objects with keys matching
-- direct_combo_components columns. Fails (and rolls back) if the components
-- array is empty or any row violates a constraint.
create or replace function public.create_direct_combo(p_combo jsonb, p_components jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_combo_id uuid;
  v_count    int;
begin
  if p_components is null or jsonb_typeof(p_components) <> 'array'
     or jsonb_array_length(p_components) = 0 then
    raise exception 'A combo must contain at least one component';
  end if;

  insert into public.direct_combos
    (name, slug, description, image_ref, fixed_price, currency, status,
     available_from, available_to, applicable_menu_version_id, sort_order,
     created_by, updated_by)
  values (
    p_combo->>'name',
    nullif(p_combo->>'slug',''),
    p_combo->>'description',
    p_combo->>'image_ref',
    coalesce((p_combo->>'fixed_price')::numeric, 0),
    coalesce(nullif(p_combo->>'currency',''), 'NGN'),
    coalesce(nullif(p_combo->>'status',''), 'active'),
    (p_combo->>'available_from')::date,
    (p_combo->>'available_to')::date,
    (p_combo->>'applicable_menu_version_id')::uuid,
    coalesce((p_combo->>'sort_order')::int, 0),
    (p_combo->>'created_by')::uuid,
    (p_combo->>'updated_by')::uuid
  )
  returning id into v_combo_id;

  insert into public.direct_combo_components
    (direct_combo_id, component_type, menu_item_id, menu_component_id,
     protein_name, swallow_name, name_snapshot, default_cut, default_size,
     default_subtype, quantity, operational_treatment, is_extra, extra_price, sort_order)
  select
    v_combo_id,
    c->>'component_type',
    (c->>'menu_item_id')::uuid,
    (c->>'menu_component_id')::uuid,
    nullif(c->>'protein_name',''),
    nullif(c->>'swallow_name',''),
    c->>'name_snapshot',
    nullif(c->>'default_cut',''),
    nullif(c->>'default_size',''),
    nullif(c->>'default_subtype',''),
    coalesce((c->>'quantity')::numeric, 1),
    coalesce(nullif(c->>'operational_treatment',''), 'kitchen_line'),
    coalesce((c->>'is_extra')::boolean, false),
    coalesce((c->>'extra_price')::numeric, 0),
    coalesce((c->>'sort_order')::int, 0)
  from jsonb_array_elements(p_components) as c;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'A combo must contain at least one component';
  end if;

  return v_combo_id;
end;
$$;

comment on function public.create_direct_combo(jsonb, jsonb) is
  'Atomically create a direct combo and its components. Rolls back on any error. '
  'SECURITY DEFINER; EXECUTE limited to service_role.';

-- replace_direct_combo_components(combo_id, components jsonb) — atomic set/reorder.
create or replace function public.replace_direct_combo_components(p_combo_id uuid, p_components jsonb)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count int;
begin
  if p_components is null or jsonb_typeof(p_components) <> 'array'
     or jsonb_array_length(p_components) = 0 then
    raise exception 'A combo must contain at least one component';
  end if;

  if not exists (select 1 from public.direct_combos where id = p_combo_id) then
    raise exception 'Combo % not found', p_combo_id;
  end if;

  delete from public.direct_combo_components where direct_combo_id = p_combo_id;

  insert into public.direct_combo_components
    (direct_combo_id, component_type, menu_item_id, menu_component_id,
     protein_name, swallow_name, name_snapshot, default_cut, default_size,
     default_subtype, quantity, operational_treatment, is_extra, extra_price, sort_order)
  select
    p_combo_id,
    c->>'component_type',
    (c->>'menu_item_id')::uuid,
    (c->>'menu_component_id')::uuid,
    nullif(c->>'protein_name',''),
    nullif(c->>'swallow_name',''),
    c->>'name_snapshot',
    nullif(c->>'default_cut',''),
    nullif(c->>'default_size',''),
    nullif(c->>'default_subtype',''),
    coalesce((c->>'quantity')::numeric, 1),
    coalesce(nullif(c->>'operational_treatment',''), 'kitchen_line'),
    coalesce((c->>'is_extra')::boolean, false),
    coalesce((c->>'extra_price')::numeric, 0),
    coalesce((c->>'sort_order')::int, 0)
  from jsonb_array_elements(p_components) as c;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'A combo must contain at least one component';
  end if;
end;
$$;

comment on function public.replace_direct_combo_components(uuid, jsonb) is
  'Atomically replace a combo''s components (set/reorder/remove). Rolls back on '
  'any error. SECURITY DEFINER; EXECUTE limited to service_role.';

-- Lock down execution to the server-side service role only.
revoke all on function public.create_direct_combo(jsonb, jsonb) from public;
revoke all on function public.replace_direct_combo_components(uuid, jsonb) from public;
grant execute on function public.create_direct_combo(jsonb, jsonb) to service_role;
grant execute on function public.replace_direct_combo_components(uuid, jsonb) to service_role;
