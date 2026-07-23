-- 031 — Direct Customer Ordering: catalogue tables.
-- Structured masters for the retail side of the house: sides/drinks/extras,
-- delivery zones, standard combos (+ their fixed components), and the retail
-- price lists that make menu items orderable to the public.
--
-- Additive and idempotent: safe to re-run. Does NOT modify migrations 001–030.
-- Money is numeric(12,2). Corporate menu/order tables stay price-free.
--
-- Design notes
-- ------------
-- • Main / Soup / Protein / Swallow reuse the EXISTING menu structures
--   (menu_item, protein_option, swallow_option). Only Side / Drink / Extra
--   lack a structured master, so menu_components fills that single gap.
-- • Standard combos are FIXED: a combo's included components cannot be swapped
--   by the customer in this phase (no "customer_choice" mode). Customers may
--   add separately-priced extras (direct_combo_components.is_extra = true).
-- • operational_treatment records how a component reaches the kitchen pipeline:
--     'kitchen_line'   — becomes / rides an order_line (meal, soup, side, swallow)
--     'protein_line'   — becomes an order_protein_lines row
--     'addon_summary'  — priced & packed but NOT a kitchen production count
--   (drinks / non-kitchen extras) unless explicitly configured otherwise.

-- ─── menu_components (Side / Drink / Extra master) ───────────────────────────
create table if not exists menu_components (
  id                           uuid primary key default gen_random_uuid(),
  component_type               text not null,
  -- allowed: 'side' | 'drink' | 'extra'
  name                         text not null,
  description                  text,
  meal_category_id             uuid references meal_categories(id),
  -- Set for sides so portioning / kitchen counting can classify them.
  default_unit                 text not null default 'Each',
  -- allowed: 'Scoops' | 'Grams' | 'Slices' | 'Pieces' | 'Each'
  default_operational_treatment text not null default 'addon_summary',
  -- allowed: 'kitchen_line' | 'protein_line' | 'addon_summary'
  status                       text not null default 'active',
  -- allowed: 'active' | 'inactive'
  image_ref                    text,
  sort_order                   integer not null default 0,
  created_at                   timestamptz not null default now(),
  created_by                   uuid,
  updated_at                   timestamptz,
  updated_by                   uuid,
  constraint menu_components_type_check
    check (component_type in ('side', 'drink', 'extra')),
  constraint menu_components_unit_check
    check (default_unit in ('Scoops', 'Grams', 'Slices', 'Pieces', 'Each')),
  constraint menu_components_treatment_check
    check (default_operational_treatment in ('kitchen_line', 'protein_line', 'addon_summary')),
  constraint menu_components_status_check
    check (status in ('active', 'inactive'))
);

create unique index if not exists idx_menu_components_type_name
  on menu_components (component_type, lower(name));
create index if not exists idx_menu_components_status
  on menu_components (status);

-- ─── delivery_zones ──────────────────────────────────────────────────────────
create table if not exists delivery_zones (
  id                      uuid primary key default gen_random_uuid(),
  name                    text not null,
  description             text,
  default_delivery_charge numeric(12,2) not null default 0,
  currency                text not null default 'NGN',
  status                  text not null default 'active',
  -- allowed: 'active' | 'inactive'
  sort_order              integer not null default 0,
  created_at              timestamptz not null default now(),
  created_by              uuid,
  updated_at              timestamptz,
  updated_by              uuid,
  constraint delivery_zones_status_check check (status in ('active', 'inactive')),
  constraint delivery_zones_charge_check check (default_delivery_charge >= 0)
);

create unique index if not exists idx_delivery_zones_name on delivery_zones (lower(name));

-- ─── direct_combos ───────────────────────────────────────────────────────────
-- A predefined package with a FIXED retail price, independent of the sum of its
-- component retail prices.
create table if not exists direct_combos (
  id                         uuid primary key default gen_random_uuid(),
  name                       text not null,
  slug                       text,
  description                text,
  image_ref                  text,
  fixed_price                numeric(12,2) not null,
  currency                   text not null default 'NGN',
  status                     text not null default 'active',
  -- allowed: 'active' | 'inactive' | 'archived'  (archived = soft-delete)
  available_from             date,
  available_to               date,
  applicable_menu_version_id uuid references menu_version(id),
  -- null = available against any published global menu version.
  sort_order                 integer not null default 0,
  created_at                 timestamptz not null default now(),
  created_by                 uuid,
  updated_at                 timestamptz,
  updated_by                 uuid,
  constraint direct_combos_status_check
    check (status in ('active', 'inactive', 'archived')),
  constraint direct_combos_price_check check (fixed_price >= 0)
);

create unique index if not exists idx_direct_combos_slug
  on direct_combos (lower(slug)) where slug is not null;
create index if not exists idx_direct_combos_status on direct_combos (status);

-- ─── direct_combo_components ─────────────────────────────────────────────────
-- The fixed components of a combo, plus optional separately-priced extras.
-- Phase 1 supports FIXED components only (no customer-selectable replacement).
create table if not exists direct_combo_components (
  id                    uuid primary key default gen_random_uuid(),
  direct_combo_id       uuid not null references direct_combos(id) on delete cascade,
  component_type        text not null,
  -- allowed: 'main' | 'soup' | 'protein' | 'side' | 'swallow' | 'drink' | 'extra'
  menu_item_id          uuid references menu_item(id),
  menu_component_id     uuid references menu_components(id),
  protein_name          text,   -- proteins/swallows are name-based vocab (per version/day)
  swallow_name          text,
  name_snapshot         text not null,   -- display label, e.g. 'Chicken'
  default_cut           text,
  default_size          text,
  default_subtype       text,
  quantity              numeric not null default 1,
  operational_treatment text not null default 'kitchen_line',
  -- allowed: 'kitchen_line' | 'protein_line' | 'addon_summary'
  is_extra              boolean not null default false,
  -- true  = optional add-on the customer may include; priced via extra_price
  -- false = fixed, included component (price is inside the combo fixed_price)
  extra_price           numeric(12,2) not null default 0,
  sort_order            integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz,
  constraint direct_combo_components_type_check
    check (component_type in ('main', 'soup', 'protein', 'side', 'swallow', 'drink', 'extra')),
  constraint direct_combo_components_treatment_check
    check (operational_treatment in ('kitchen_line', 'protein_line', 'addon_summary')),
  constraint direct_combo_components_qty_check check (quantity > 0),
  constraint direct_combo_components_extra_price_check check (extra_price >= 0)
);

create index if not exists idx_direct_combo_components_combo
  on direct_combo_components (direct_combo_id);

-- ─── retail_price_lists ──────────────────────────────────────────────────────
-- Versioned price-list header. Exactly one active DEFAULT list applies when no
-- menu-version-specific override list matches the order's resolved menu version.
create table if not exists retail_price_lists (
  id                         uuid primary key default gen_random_uuid(),
  name                       text not null,
  status                     text not null default 'draft',
  -- allowed: 'draft' | 'active' | 'superseded'
  currency                   text not null default 'NGN',
  effective_from             date not null,
  effective_to               date,
  is_default                 boolean not null default false,
  applicable_menu_version_id uuid references menu_version(id),
  -- null      = general list (candidate for the default)
  -- non-null  = menu-version-specific override list
  notes                      text,
  created_at                 timestamptz not null default now(),
  created_by                 uuid,
  updated_at                 timestamptz,
  updated_by                 uuid,
  constraint retail_price_lists_status_check
    check (status in ('draft', 'active', 'superseded'))
);

-- Only one active default list at a time (all matching rows share is_default =
-- true, so a unique index over the filtered set permits exactly one).
create unique index if not exists idx_retail_price_lists_one_active_default
  on retail_price_lists (is_default) where is_default and status = 'active';
create index if not exists idx_retail_price_lists_status on retail_price_lists (status);
create index if not exists idx_retail_price_lists_menu_version
  on retail_price_lists (applicable_menu_version_id);

-- ─── retail_prices ───────────────────────────────────────────────────────────
-- Per-item retail price within a list, plus an explicit direct-availability
-- gate. A priceable item with no available price cannot be ordered directly.
create table if not exists retail_prices (
  id                       uuid primary key default gen_random_uuid(),
  retail_price_list_id     uuid not null references retail_price_lists(id) on delete cascade,
  priceable_type           text not null,
  -- allowed: 'menu_item' | 'menu_component' | 'protein' | 'swallow'
  menu_item_id             uuid references menu_item(id),
  menu_component_id        uuid references menu_components(id),
  protein_name             text,
  swallow_name             text,
  unit_price               numeric(12,2) not null,
  currency                 text not null default 'NGN',
  is_available_for_direct  boolean not null default true,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz,
  constraint retail_prices_type_check
    check (priceable_type in ('menu_item', 'menu_component', 'protein', 'swallow')),
  constraint retail_prices_price_check check (unit_price >= 0),
  -- Exactly one reference column must be populated, matching priceable_type.
  constraint retail_prices_ref_check check (
    (priceable_type = 'menu_item'      and menu_item_id is not null and menu_component_id is null and protein_name is null and swallow_name is null) or
    (priceable_type = 'menu_component' and menu_component_id is not null and menu_item_id is null and protein_name is null and swallow_name is null) or
    (priceable_type = 'protein'        and protein_name is not null and menu_item_id is null and menu_component_id is null and swallow_name is null) or
    (priceable_type = 'swallow'        and swallow_name is not null and menu_item_id is null and menu_component_id is null and protein_name is null)
  )
);

create index if not exists idx_retail_prices_list on retail_prices (retail_price_list_id);
create index if not exists idx_retail_prices_menu_item on retail_prices (menu_item_id);
create index if not exists idx_retail_prices_menu_component on retail_prices (menu_component_id);
-- One price per resolved item per list (partial uniques per reference kind).
create unique index if not exists idx_retail_prices_uniq_menu_item
  on retail_prices (retail_price_list_id, menu_item_id) where menu_item_id is not null;
create unique index if not exists idx_retail_prices_uniq_menu_component
  on retail_prices (retail_price_list_id, menu_component_id) where menu_component_id is not null;
create unique index if not exists idx_retail_prices_uniq_protein
  on retail_prices (retail_price_list_id, lower(protein_name)) where protein_name is not null;
create unique index if not exists idx_retail_prices_uniq_swallow
  on retail_prices (retail_price_list_id, lower(swallow_name)) where swallow_name is not null;

-- RLS is applied in migration 036 (after all direct-ordering tables exist).
