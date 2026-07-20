-- 029 — Meal Portioning & Kitchen Quantity Estimation (Phase 1).
-- Adds protein portion rules to customer portion profiles, a global
-- meal-category mapping vocabulary, multi-protein order lines, calculation
-- assumption tracking, and optional location/department capture on orders.
-- Additive and idempotent: safe to re-run. Does not modify migrations 001–028.
--
-- Design notes
-- ------------
-- • The "Customer Meal Portion Profile" of Phase 1 is the EXISTING
--   portion_profiles + portion_components pair from migration 009 (already
--   effective-dated with a Draft → Active → Superseded lifecycle and an admin
--   UI). This migration only adds what is missing: per-protein rules attached
--   to the same profile, so protein defaults inherit the profile's customer,
--   effective dates, and status.
-- • meal_category_mappings is the source of truth for meal → portion category.
--   menu_item.category is unreliable (empty in current data) and is scoped to
--   a menu version, whereas portioning needs a stable global vocabulary.

-- ─── meal_category_mappings ──────────────────────────────────────────────────
-- Maps a canonical meal/side name to its portion category and counting unit.
-- Lookup is by lower(meal_name); one active mapping per meal name.

create table if not exists meal_category_mappings (
  id            uuid primary key default gen_random_uuid(),
  meal_name     text not null,
  meal_category text not null,
  -- allowed: 'Rice Meal' | 'Swallow' | 'Other Meal' | 'Side'
  unit          text not null,
  -- allowed: 'Scoops' | 'Grams' | 'Slices' | 'Pieces'
  status        text not null default 'Active',
  -- allowed: 'Active' | 'Inactive'
  created_at    timestamptz not null default now(),
  updated_at    timestamptz,
  constraint meal_category_mappings_category_check
    check (meal_category in ('Rice Meal', 'Swallow', 'Other Meal', 'Side')),
  constraint meal_category_mappings_unit_check
    check (unit in ('Scoops', 'Grams', 'Slices', 'Pieces')),
  constraint meal_category_mappings_status_check
    check (status in ('Active', 'Inactive'))
);

create unique index if not exists idx_meal_category_mappings_name
  on meal_category_mappings (lower(meal_name));

-- ─── portion_protein_rules ───────────────────────────────────────────────────
-- Customer Protein Portion Profile: one row per protein type within a portion
-- profile. Defines the default quantity, unit, and variant (cut / size /
-- subtype) applied when an order does not state them explicitly.
--
--   Chicken → default_cut:    'Cut 4' | 'Cut 8' | 'Cut 10'
--   Turkey  → default_size:   'Small' | 'Large'
--   Fish    → default_subtype: fish type, e.g. 'Hake'
-- Other proteins (Beef, Assorted, Goatmeat, …) leave the variant fields null.

create table if not exists portion_protein_rules (
  id                 uuid primary key default gen_random_uuid(),
  portion_profile_id uuid not null references portion_profiles(id) on delete cascade,
  protein_type       text not null,
  default_quantity   numeric not null default 1,
  unit               text not null default 'Pieces',
  -- allowed: 'Pieces' | 'Cuts'
  default_cut        text,
  default_size       text,
  default_subtype    text,
  sort_order         integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz,
  constraint portion_protein_rules_unit_check
    check (unit in ('Pieces', 'Cuts')),
  constraint portion_protein_rules_qty_check
    check (default_quantity > 0),
  unique (portion_profile_id, protein_type)
);

create index if not exists idx_portion_protein_rules_profile
  on portion_protein_rules (portion_profile_id);

-- ─── order_protein_lines ─────────────────────────────────────────────────────
-- Multi-protein breakdown of an order line. order_line.protein_name remains
-- (single flat value, legacy) but calculation reads these rows when present.
-- Rows are written by the manual-order flow and the upload pipeline where the
-- source data allows; legacy rows without protein lines are parsed on the fly
-- by the calculation service.

create table if not exists order_protein_lines (
  id              uuid primary key default gen_random_uuid(),
  order_line_id   uuid not null references order_line(id) on delete cascade,
  protein_type    text not null,
  quantity        numeric not null default 1,
  unit            text not null default 'Pieces',
  cut             text,
  size            text,
  subtype         text,
  -- True when the quantity/variant came from the customer's portion-profile
  -- default rather than being explicitly stated on the order.
  is_from_default boolean not null default false,
  source          text not null default 'parsed',
  -- allowed: 'parsed' | 'manual' | 'default'
  created_at      timestamptz not null default now(),
  constraint order_protein_lines_qty_check check (quantity > 0)
);

create index if not exists idx_order_protein_lines_order_line
  on order_protein_lines (order_line_id);

-- ─── kitchen_calculation_assumptions ─────────────────────────────────────────
-- Exception / Assumption Report rows recorded whenever the calculation service
-- applies a default or encounters missing information.
-- Severity semantics:
--   'Assumption' — safe default applied and included in totals.
--   'Warning'    — included in totals but needs review.
--   'Error'      — EXCLUDED from production totals; clearly flagged.

create table if not exists kitchen_calculation_assumptions (
  id                         uuid primary key default gen_random_uuid(),
  production_quantity_run_id uuid references production_quantity_runs(id) on delete cascade,
  service_day                date not null,
  customer_id                uuid references customer(id),
  order_line_id              uuid references order_line(id) on delete set null,
  order_ref                  text,
  meal_name                  text,
  issue                      text not null,
  system_action              text not null,
  severity                   text not null,
  created_at                 timestamptz not null default now(),
  constraint kitchen_calc_assumptions_severity_check
    check (severity in ('Assumption', 'Warning', 'Error'))
);

create index if not exists idx_kitchen_calc_assumptions_day
  on kitchen_calculation_assumptions (service_day);

create index if not exists idx_kitchen_calc_assumptions_run
  on kitchen_calculation_assumptions (production_quantity_run_id);

create index if not exists idx_kitchen_calc_assumptions_customer_day
  on kitchen_calculation_assumptions (customer_id, service_day);

-- ─── order_line: optional location / department capture ─────────────────────
-- Populated by parsers whose upload formats carry these columns (e.g. Avon's
-- "Location"). Null elsewhere; the Packing Manifest shows "—" when absent.

alter table order_line add column if not exists location_name text;
alter table order_line add column if not exists department    text;

-- ─── Seed: baseline meal-category mappings ───────────────────────────────────
-- Idempotent: each row is only inserted when no mapping (of any status)
-- exists for that meal name. Admins manage the rest through the UI.

insert into meal_category_mappings (meal_name, meal_category, unit)
select v.meal_name, v.meal_category, v.unit
from (values
  ('Jollof Rice',    'Rice Meal',  'Scoops'),
  ('Fried Rice',     'Rice Meal',  'Scoops'),
  ('White Rice',     'Rice Meal',  'Scoops'),
  ('Eba',            'Swallow',    'Grams'),
  ('Semovita',       'Swallow',    'Grams'),
  ('Pounded Yam',    'Swallow',    'Grams'),
  ('Beans Porridge', 'Other Meal', 'Grams'),
  ('Yam Porridge',   'Other Meal', 'Grams'),
  ('Fried Plantain', 'Side',       'Slices'),
  ('Potatoes',       'Side',       'Pieces')
) as v(meal_name, meal_category, unit)
where not exists (
  select 1 from meal_category_mappings m
  where lower(m.meal_name) = lower(v.meal_name)
);

-- ─── Row Level Security ──────────────────────────────────────────────────────
-- Supabase enables RLS on new tables by default; without policies every access
-- is silently denied (see migration 025's background note). These tables
-- follow the current posture of their sibling portioning/order tables
-- (RLS effectively open in development — 001/009 tables run with RLS
-- disabled): open SELECT for all roles, and writes allowed for the anon
-- singleton used by the app's API routes, which enforce authorisation in
-- application code via getAppSession() + hasPermission() before writing.
-- Tighten these policies together with the base tables when real RLS lands.

alter table meal_category_mappings           enable row level security;
alter table portion_protein_rules            enable row level security;
alter table order_protein_lines              enable row level security;
alter table kitchen_calculation_assumptions  enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'meal_category_mappings' and policyname = 'Open access (dev posture)'
  ) then
    create policy "Open access (dev posture)" on meal_category_mappings
      for all using (true) with check (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where tablename = 'portion_protein_rules' and policyname = 'Open access (dev posture)'
  ) then
    create policy "Open access (dev posture)" on portion_protein_rules
      for all using (true) with check (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where tablename = 'order_protein_lines' and policyname = 'Open access (dev posture)'
  ) then
    create policy "Open access (dev posture)" on order_protein_lines
      for all using (true) with check (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where tablename = 'kitchen_calculation_assumptions' and policyname = 'Open access (dev posture)'
  ) then
    create policy "Open access (dev posture)" on kitchen_calculation_assumptions
      for all using (true) with check (true);
  end if;
end $$;
