-- 030 — Configurable Meal Category Master (Phase 1 revision).
-- Meal categories become admin-managed data instead of a hardcoded list, so
-- new categories (e.g. Soup, measured in Scoops) can be added without schema
-- or code changes. Additive and idempotent: safe to re-run. Does not modify
-- migration 029; existing mapping rows are preserved and back-linked.
--
-- Units remain a controlled list (Scoops / Grams / Slices / Pieces); only the
-- categories themselves are configurable.

-- ─── meal_categories (Meal Category Master) ──────────────────────────────────

create table if not exists meal_categories (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  default_unit text not null,
  -- allowed: 'Scoops' | 'Grams' | 'Slices' | 'Pieces'
  status       text not null default 'Active',
  -- allowed: 'Active' | 'Inactive'
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  constraint meal_categories_unit_check
    check (default_unit in ('Scoops', 'Grams', 'Slices', 'Pieces')),
  constraint meal_categories_status_check
    check (status in ('Active', 'Inactive'))
);

create unique index if not exists idx_meal_categories_name
  on meal_categories (lower(name));

-- ─── Seed the default categories ─────────────────────────────────────────────

insert into meal_categories (name, default_unit, sort_order)
select v.name, v.default_unit, v.sort_order
from (values
  ('Rice Meal',      'Scoops', 10),
  ('Swallow',        'Grams',  20),
  ('Soup',           'Scoops', 30),
  ('Other Meal',     'Grams',  40),
  ('Fried Plantain', 'Slices', 50),
  ('Potatoes',       'Pieces', 60)
) as v(name, default_unit, sort_order)
where not exists (
  select 1 from meal_categories c where lower(c.name) = lower(v.name)
);

-- ─── Backfill categories referenced by existing mappings ─────────────────────
-- Any category name already used by meal_category_mappings but missing from
-- the master (e.g. 'Side' from the 029 seed) is inserted so existing mappings
-- and portion profiles keep working unchanged.

insert into meal_categories (name, default_unit, status, sort_order)
select m.meal_category, min(m.unit), 'Active', 100
from meal_category_mappings m
where not exists (
  select 1 from meal_categories c where lower(c.name) = lower(m.meal_category)
)
group by m.meal_category;

-- ─── Link mappings to the master ─────────────────────────────────────────────
-- Option A (safe additive): add meal_category_id alongside the existing
-- meal_category text. The application writes both; the text column stays as a
-- denormalised display value until a future cleanup migration.

alter table meal_category_mappings
  add column if not exists meal_category_id uuid references meal_categories(id);

update meal_category_mappings m
set meal_category_id = c.id
from meal_categories c
where m.meal_category_id is null
  and lower(c.name) = lower(m.meal_category);

create index if not exists idx_meal_category_mappings_category
  on meal_category_mappings (meal_category_id);

-- ─── Remove the hardcoded category CHECK from 029 ────────────────────────────
-- Categories are now validated against meal_categories in application logic
-- (and referentially via meal_category_id). The unit CHECK is kept — units
-- remain a controlled list.

alter table meal_category_mappings
  drop constraint if exists meal_category_mappings_category_check;

-- ─── Seed additional meal mappings ───────────────────────────────────────────
-- Insert-if-missing by meal name; existing rows (including 'Fried Plantain'
-- and 'Potatoes' mapped to 'Side' by 029) are left untouched.

insert into meal_category_mappings (meal_name, meal_category, unit, meal_category_id)
select v.meal_name, c.name, v.unit, c.id
from (values
  -- Rice meals
  ('Coconut Rice',     'Rice Meal',  'Scoops'),
  ('Native Rice',      'Rice Meal',  'Scoops'),
  -- Swallows
  ('Wheat',            'Swallow',    'Grams'),
  ('Amala',            'Swallow',    'Grams'),
  ('Fufu',             'Swallow',    'Grams'),
  -- Soups
  ('Egusi Soup',       'Soup',       'Scoops'),
  ('Afang Soup',       'Soup',       'Scoops'),
  ('Vegetable Soup',   'Soup',       'Scoops'),
  ('Okra Soup',        'Soup',       'Scoops'),
  ('Ogbono Soup',      'Soup',       'Scoops'),
  ('Oha Soup',         'Soup',       'Scoops'),
  ('Bitterleaf Soup',  'Soup',       'Scoops'),
  ('Edikaikong Soup',  'Soup',       'Scoops'),
  ('Banga Soup',       'Soup',       'Scoops'),
  -- Other meals
  ('Moi Moi',          'Other Meal', 'Grams'),
  ('Spaghetti',        'Other Meal', 'Grams'),
  ('Noodles',          'Other Meal', 'Grams')
) as v(meal_name, category_name, unit)
join meal_categories c on lower(c.name) = lower(v.category_name)
where not exists (
  select 1 from meal_category_mappings m
  where lower(m.meal_name) = lower(v.meal_name)
);

-- ─── Row Level Security ──────────────────────────────────────────────────────
-- Same dev posture as the other portioning tables (see 029's note): open
-- policy; authorisation is enforced in API routes via getAppSession() +
-- hasPermission() before writes.

alter table meal_categories enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'meal_categories' and policyname = 'Open access (dev posture)'
  ) then
    create policy "Open access (dev posture)" on meal_categories
      for all using (true) with check (true);
  end if;
end $$;
