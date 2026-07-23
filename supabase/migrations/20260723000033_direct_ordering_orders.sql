-- 033 — Direct Customer Ordering: order header, items, components, the
-- operational-line link table, status history, and revision/regeneration fields.
--
-- Additive and idempotent. Does NOT modify migrations 001–032.
--
-- Structure (three levels + a link table)
-- ---------------------------------------
--   direct_orders                    header: workflow status, money, snapshot
--     └ direct_order_items           one cart entry: combo | custom_meal | standalone_item
--         └ direct_order_item_components  the priced component selections
--   direct_order_component_lines     component → operational order_line link(s)
--   direct_order_status_history      append-only audit of status transitions
--
-- Nothing here writes to order_line. Explosion into the operational pipeline
-- happens only when staff move an order to 'approved_for_production'
-- (migration 035 widens order_protein_lines.source; the service layer performs
-- the idempotent explosion guarded by direct_orders.exploded_at).

-- ─── direct_orders ───────────────────────────────────────────────────────────
create table if not exists direct_orders (
  id                      uuid primary key default gen_random_uuid(),
  order_reference         text not null,   -- DCO-YYYYMMDD-NNNN (see migration 032)
  direct_customer_id      uuid not null references direct_customers(id),
  direct_order_link_id    uuid references direct_order_links(id),
  service_day             date not null,
  menu_version_id         uuid references menu_version(id),  -- resolved & priced-against version
  retail_price_list_id    uuid references retail_price_lists(id),
  fulfilment_status       text not null default 'submitted',
  payment_status          text not null default 'payment_pending',
  fulfilment_method       text not null,
  -- allowed: 'pickup' | 'delivery'

  -- ── Money (numeric(12,2)); all recomputed server-side on submission ──
  currency                text not null default 'NGN',
  subtotal                numeric(12,2) not null default 0,
  discount_total          numeric(12,2) not null default 0,
  discount_reason         text,
  discount_authorised_by  uuid,
  delivery_charge         numeric(12,2) not null default 0,
  tax_rate_snapshot       numeric(6,3)  not null default 0,   -- percent; default 0 (no tax imposed)
  tax_total               numeric(12,2) not null default 0,
  grand_total             numeric(12,2) not null default 0,
  amount_paid             numeric(12,2) not null default 0,
  balance_due             numeric(12,2) not null default 0,
  pricing_snapshot        jsonb,        -- full immutable capture of the priced order

  -- ── Operational pipeline linkage ──
  order_batch_id          uuid references order_batch(id),  -- set once at explosion
  exploded_at             timestamptz,                      -- idempotency guard
  regeneration_required   boolean not null default false,   -- a released day needs a fresh production run
  regeneration_reason     text,

  -- ── Notes / metadata ──
  customer_notes          text,
  internal_notes          text,
  idempotency_key         text,          -- duplicate-submission control
  request_ip              text,
  request_user_agent      text,

  submitted_at            timestamptz not null default now(),
  approved_at             timestamptz,
  approved_by             uuid,
  created_at              timestamptz not null default now(),
  created_by              uuid,          -- null for public submissions
  updated_at              timestamptz,
  updated_by              uuid,

  constraint direct_orders_fulfilment_status_check check (fulfilment_status in (
    'submitted', 'under_review', 'confirmed', 'approved_for_production',
    'in_production', 'packed', 'dispatched', 'delivered',
    'on_hold', 'amendment_required', 'declined', 'cancelled', 'failed_delivery'
  )),
  constraint direct_orders_payment_status_check check (payment_status in (
    'payment_pending', 'partially_paid', 'paid',
    'payment_on_delivery', 'invoiced', 'waived', 'refunded'
  )),
  constraint direct_orders_fulfilment_method_check check (fulfilment_method in ('pickup', 'delivery')),
  constraint direct_orders_money_check check (
    subtotal >= 0 and discount_total >= 0 and delivery_charge >= 0
    and tax_rate_snapshot >= 0 and tax_total >= 0 and grand_total >= 0
    and amount_paid >= 0
  )
);

create unique index if not exists idx_direct_orders_reference on direct_orders (order_reference);
create unique index if not exists idx_direct_orders_idempotency
  on direct_orders (idempotency_key) where idempotency_key is not null;
create index if not exists idx_direct_orders_service_day_status
  on direct_orders (service_day, fulfilment_status);
create index if not exists idx_direct_orders_customer on direct_orders (direct_customer_id);
create index if not exists idx_direct_orders_batch on direct_orders (order_batch_id);
create index if not exists idx_direct_orders_regeneration
  on direct_orders (service_day) where regeneration_required;

-- ─── direct_order_items (cart entries) ───────────────────────────────────────
-- One row per combo instance, customised meal, or standalone item. Carries the
-- quantity multiplier and the item-level price snapshot. Revisions preserve the
-- original submitted / previously-approved snapshots: an amended item is written
-- as a NEW row (revision_no + 1, is_current = true) and the prior row is marked
-- superseded rather than mutated.
create table if not exists direct_order_items (
  id                    uuid primary key default gen_random_uuid(),
  direct_order_id       uuid not null references direct_orders(id) on delete cascade,
  item_type             text not null,
  -- allowed: 'combo' | 'custom_meal' | 'standalone_item'
  direct_combo_id       uuid references direct_combos(id),   -- set for 'combo'
  name_snapshot         text not null,
  description_snapshot  text,
  image_ref_snapshot    text,
  quantity              integer not null default 1,          -- the multiplier
  unit_price_snapshot   numeric(12,2) not null default 0,
  line_total_snapshot   numeric(12,2) not null default 0,    -- unit_price_snapshot * quantity
  price_source          text not null default 'component_sum',
  -- allowed: 'combo_fixed' | 'component_sum'
  currency              text not null default 'NGN',

  -- ── Revision support ──
  revision_no           integer not null default 1,
  is_current            boolean not null default true,
  superseded_at         timestamptz,
  superseded_by_item_id uuid references direct_order_items(id),

  sort_order            integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz,

  constraint direct_order_items_type_check
    check (item_type in ('combo', 'custom_meal', 'standalone_item')),
  constraint direct_order_items_price_source_check
    check (price_source in ('combo_fixed', 'component_sum')),
  constraint direct_order_items_qty_check check (quantity > 0),
  constraint direct_order_items_revision_check check (revision_no >= 1)
);

create index if not exists idx_direct_order_items_order on direct_order_items (direct_order_id);
create index if not exists idx_direct_order_items_current
  on direct_order_items (direct_order_id) where is_current;
create index if not exists idx_direct_order_items_combo on direct_order_items (direct_combo_id);

-- ─── direct_order_item_components (priced selections) ────────────────────────
-- The individual component selections inside an item. Each meal-bearing one
-- explodes into order_line / order_protein_lines; drinks/extras stay as
-- add-on-summary rows (priced, packed, reported — never forced into order_line).
create table if not exists direct_order_item_components (
  id                    uuid primary key default gen_random_uuid(),
  direct_order_id       uuid not null references direct_orders(id) on delete cascade,
  direct_order_item_id  uuid not null references direct_order_items(id) on delete cascade,
  component_type        text not null,
  -- allowed: 'main' | 'soup' | 'protein' | 'side' | 'swallow' | 'drink' | 'extra'
  source_kind           text not null,
  -- allowed: 'menu_item' | 'menu_component' | 'protein' | 'swallow'
  menu_item_id          uuid references menu_item(id),
  menu_component_id     uuid references menu_components(id),
  name_snapshot         text not null,
  quantity              numeric not null default 1,     -- per one item unit
  cut                   text,
  size                  text,
  subtype               text,
  unit_price_snapshot   numeric(12,2) not null default 0,
  line_total_snapshot   numeric(12,2) not null default 0,
  retail_price_id       uuid references retail_prices(id),  -- price provenance
  is_priced             boolean not null default true,
  -- false for combo-bundled components (their cost is inside the combo fixed price)
  operational_treatment text not null default 'kitchen_line',
  -- allowed: 'kitchen_line' | 'protein_line' | 'addon_summary'
  sort_order            integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz,

  constraint direct_order_item_components_type_check
    check (component_type in ('main', 'soup', 'protein', 'side', 'swallow', 'drink', 'extra')),
  constraint direct_order_item_components_source_kind_check
    check (source_kind in ('menu_item', 'menu_component', 'protein', 'swallow')),
  constraint direct_order_item_components_treatment_check
    check (operational_treatment in ('kitchen_line', 'protein_line', 'addon_summary')),
  constraint direct_order_item_components_qty_check check (quantity > 0)
);

create index if not exists idx_doic_order on direct_order_item_components (direct_order_id);
create index if not exists idx_doic_item on direct_order_item_components (direct_order_item_id);
create index if not exists idx_doic_type on direct_order_item_components (component_type);

-- ─── direct_order_component_lines (operational link table) ───────────────────
-- Links a priced component to the operational order_line it produced at
-- explosion. A component maps to AT MOST one line via a given link_role, and a
-- line may aggregate several components (e.g. main anchors the line; a side and
-- a swallow ride the same line). The unique guard makes explosion idempotent and
-- prevents double-counting.
--   link_role: 'anchor'          — the meal/soup that created the line
--              'side'            — a side held on an existing line
--              'swallow'         — a swallow held on an existing line
--              'protein'         — a protein on its parent main/soup line
--              'protein_carrier' — a protein on a dedicated protein-carrier line
--                                  (no meal name; "Standalone Protein")
create table if not exists direct_order_component_lines (
  id                             uuid primary key default gen_random_uuid(),
  direct_order_item_component_id uuid not null references direct_order_item_components(id) on delete cascade,
  order_line_id                  uuid not null references order_line(id) on delete cascade,
  order_protein_line_id          uuid references order_protein_lines(id) on delete set null,
  link_role                      text not null,
  created_at                     timestamptz not null default now(),
  constraint docl_role_check check (link_role in ('anchor', 'side', 'swallow', 'protein', 'protein_carrier'))
);

-- One operational link per component (prevents re-explosion double-counting).
create unique index if not exists idx_docl_component on direct_order_component_lines (direct_order_item_component_id);
create index if not exists idx_docl_order_line on direct_order_component_lines (order_line_id);

-- ─── direct_order_status_history (append-only) ───────────────────────────────
-- Records every fulfilment / payment / dispatch transition, plus the
-- release-interaction events used by regeneration handling
-- (e.g. approved_awaiting_release, approved_after_release, amended_after_release,
-- cancelled_after_release) captured via status_domain = 'release'.
create table if not exists direct_order_status_history (
  id              uuid primary key default gen_random_uuid(),
  direct_order_id uuid not null references direct_orders(id) on delete cascade,
  status_domain   text not null,
  -- allowed: 'fulfilment' | 'payment' | 'dispatch' | 'release'
  from_status     text,
  to_status       text not null,
  reason          text,
  notes           text,
  changed_by      uuid,        -- null for system / public transitions
  changed_at      timestamptz not null default now(),
  constraint dosh_domain_check check (status_domain in ('fulfilment', 'payment', 'dispatch', 'release'))
);

create index if not exists idx_dosh_order on direct_order_status_history (direct_order_id, changed_at);

-- RLS is applied in migration 036.
