-- 037 — Direct Customer Ordering: idempotent seed / configuration data.
--
-- Seeds ONLY operational scaffolding required to route approved direct orders
-- through the existing kitchen pipeline. It invents NO commercial prices and NO
-- delivery charges: the default retail price list is created empty (admins add
-- priced, available rows), and no delivery zones are seeded (no business data).
--
-- Safe to re-run: every insert is guarded by NOT EXISTS.

-- ─── 1. Direct Customers system customer ─────────────────────────────────────
-- Individuals are routed through this pseudo-corporate customer so order_line,
-- dashboard_release, portioning, production and the manifest work unchanged.
insert into customer (display_name, status, is_system_customer)
select 'Direct Customers', 'Active', true
where not exists (
  select 1 from customer where display_name = 'Direct Customers'
);

-- ─── 2. DRAFT portion profile for Direct Customers ───────────────────────────
-- Seeded as DRAFT, never Active: the quantities below are unreviewed
-- placeholders and must not silently drive production. An authorised operator
-- reviews and activates this profile (Portion Profiles UI) before direct orders
-- are produced. Until then the kitchen calculation correctly flags direct orders
-- as "no active portion profile" and excludes them — the safe default.
insert into portion_profiles (customer_id, name, status, effective_from, default_overage_percentage, notes)
select c.id, 'Direct Customers Default', 'Draft', date '2026-01-01', 0,
       'Auto-seeded DRAFT portion profile for Direct Customer Ordering. '
       'Quantities are unreviewed placeholders — review and activate before production.'
from customer c
where c.display_name = 'Direct Customers'
  and not exists (
    select 1 from portion_profiles p
    where p.customer_id = c.id and p.name = 'Direct Customers Default'
  );

-- ─── 3. Portion components for the Direct Customers profile ──────────────────
-- One row per meal category the direct menu can produce. Quantities are review-
-- ready operational defaults.
insert into portion_components (portion_profile_id, meal_category, component_name, quantity, unit, sort_order)
select p.id, v.meal_category, v.component_name, v.quantity, v.unit, v.sort_order
from portion_profiles p
join customer c on c.id = p.customer_id and c.display_name = 'Direct Customers'
cross join (values
  ('Rice Meal',  'Rice Meal',  2, 'Scoops', 10),
  ('Swallow',    'Swallow',  250, 'Grams',  20),
  ('Soup',       'Soup',       1, 'Scoops', 30),
  ('Other Meal', 'Other Meal', 300, 'Grams', 40),
  ('Side',       'Side',       1, 'Pieces', 50)
) as v(meal_category, component_name, quantity, unit, sort_order)
where p.name = 'Direct Customers Default'
  and not exists (
    select 1 from portion_components pc
    where pc.portion_profile_id = p.id and pc.meal_category = v.meal_category
  );

-- ─── 4. Protein rules for the Direct Customers profile ───────────────────────
-- Default cut/size/subtype applied when an order does not state them.
insert into portion_protein_rules
  (portion_profile_id, protein_type, default_quantity, unit, default_cut, default_size, default_subtype, sort_order)
select p.id, v.protein_type, v.default_quantity, v.unit, v.default_cut, v.default_size, v.default_subtype, v.sort_order
from portion_profiles p
join customer c on c.id = p.customer_id and c.display_name = 'Direct Customers'
cross join (values
  ('Chicken',  1, 'Pieces', 'Cut 8', null,    null,   10),
  ('Beef',     1, 'Pieces', null,    null,    null,   20),
  ('Turkey',   1, 'Pieces', null,    'Large', null,   30),
  ('Fish',     1, 'Pieces', null,    null,    'Hake', 40),
  ('Goatmeat', 1, 'Pieces', null,    null,    null,   50),
  ('Assorted', 1, 'Pieces', null,    null,    null,   60)
) as v(protein_type, default_quantity, unit, default_cut, default_size, default_subtype, sort_order)
where p.name = 'Direct Customers Default'
  and not exists (
    select 1 from portion_protein_rules r
    where r.portion_profile_id = p.id and r.protein_type = v.protein_type
  );

-- ─── 5. Essential meal-category mappings ─────────────────────────────────────
-- Names used by seeded combos/customised sides that migrations 029/030 did not
-- already map. Insert-if-missing (any status).
insert into meal_category_mappings (meal_name, meal_category, unit, meal_category_id)
select v.meal_name, mc.name, v.unit, mc.id
from (values
  ('Dodo', 'Side', 'Slices')
) as v(meal_name, category_name, unit)
join meal_categories mc on lower(mc.name) = lower(v.category_name)
where not exists (
  select 1 from meal_category_mappings m where lower(m.meal_name) = lower(v.meal_name)
);

-- ─── 6. Structured Side component master rows ────────────────────────────────
-- Dodo as a structured kitchen side (linked to the Side category) so it can be
-- selected in customised orders and counted operationally. Drinks/extras are
-- left for admins to configure (no invented catalogue). No prices seeded — the
-- item is only orderable once an admin adds an available retail price.
insert into menu_components (component_type, name, meal_category_id, default_unit, default_operational_treatment, status)
select 'side', 'Dodo', mc.id, 'Slices', 'kitchen_line', 'active'
from meal_categories mc
where lower(mc.name) = 'side'
  and not exists (
    select 1 from menu_components m where m.component_type = 'side' and lower(m.name) = 'dodo'
  );

-- ─── 7. Default NGN retail price list (empty; configuration-ready) ───────────
-- Active default container with NO priced rows — no commercial prices invented.
-- Items become orderable only when an admin adds available retail_prices rows.
insert into retail_price_lists (name, status, currency, effective_from, is_default, notes)
select 'Default Retail Price List (NGN)', 'active', 'NGN', date '2026-01-01', true,
       'Auto-seeded default retail price list. Empty — add priced, available items before public ordering.'
where not exists (
  select 1 from retail_price_lists where is_default and status = 'active'
);

-- ─── 8. Delivery zones ───────────────────────────────────────────────────────
-- None seeded: no existing business data defines zones or charges. Admins add
-- them (with real charges) before enabling delivery. See migration 034 schema.
