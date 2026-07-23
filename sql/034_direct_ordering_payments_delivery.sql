-- 034 — Direct Customer Ordering: manual payment transactions and delivery /
-- dispatch records.
--
-- Additive and idempotent. Does NOT modify migrations 001–033.
--
-- Payment is NOT collected through the public link in this release; authorised
-- staff record transactions manually. direct_orders.amount_paid / payment_status
-- are maintained by the service layer from these rows
-- (amount_paid = Σ payments − Σ refunds/reversals).

-- ─── direct_order_payments ───────────────────────────────────────────────────
create table if not exists direct_order_payments (
  id                  uuid primary key default gen_random_uuid(),
  direct_order_id     uuid not null references direct_orders(id) on delete cascade,
  txn_type            text not null default 'payment',
  -- allowed: 'payment' | 'refund' | 'reversal' | 'adjustment'
  amount              numeric(12,2) not null,     -- always > 0; sign implied by txn_type
  currency            text not null default 'NGN',
  payment_date        date not null default current_date,
  payment_method      text not null,
  -- allowed: 'cash' | 'bank_transfer' | 'pos' | 'card' | 'ussd' | 'wallet'
  --          | 'on_delivery' | 'invoice' | 'waived' | 'other'
  reference           text,          -- bank / POS reference
  notes               text,
  evidence_ref        text,          -- storage path / URL, optional
  reverses_payment_id uuid references direct_order_payments(id),  -- refund/reversal link
  recorded_by         uuid not null, -- staff user_profiles.id (enforced in app layer)
  recorded_at         timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  constraint direct_order_payments_txn_type_check
    check (txn_type in ('payment', 'refund', 'reversal', 'adjustment')),
  constraint direct_order_payments_method_check check (payment_method in (
    'cash', 'bank_transfer', 'pos', 'card', 'ussd', 'wallet',
    'on_delivery', 'invoice', 'waived', 'other'
  )),
  constraint direct_order_payments_amount_check check (amount > 0)
);

create index if not exists idx_direct_order_payments_order on direct_order_payments (direct_order_id);
create index if not exists idx_direct_order_payments_recorded_by on direct_order_payments (recorded_by);

-- ─── direct_order_deliveries ─────────────────────────────────────────────────
-- One delivery/dispatch record per order (pickup or delivery). No route
-- optimisation in this phase — just the fields to fulfil and confirm.
create table if not exists direct_order_deliveries (
  id                          uuid primary key default gen_random_uuid(),
  direct_order_id             uuid not null references direct_orders(id) on delete cascade,
  fulfilment_method           text not null,
  -- allowed: 'pickup' | 'delivery'
  delivery_zone_id            uuid references delivery_zones(id),
  address                     text,
  landmark                    text,
  preferred_window_start      timestamptz,
  preferred_window_end        timestamptz,
  delivery_instructions       text,
  assigned_to                 uuid,        -- optional delivery person (user_profiles.id)
  dispatch_status             text not null default 'pending',
  -- allowed: 'pending' | 'assigned' | 'dispatched' | 'in_transit' | 'delivered' | 'failed' | 'returned'
  dispatched_at               timestamptz,
  delivered_at                timestamptz,
  recipient_name              text,
  delivery_confirmation_notes text,
  delivery_charge_snapshot    numeric(12,2) not null default 0,
  created_at                  timestamptz not null default now(),
  created_by                  uuid,
  updated_at                  timestamptz,
  updated_by                  uuid,
  constraint direct_order_deliveries_method_check check (fulfilment_method in ('pickup', 'delivery')),
  constraint direct_order_deliveries_dispatch_status_check check (dispatch_status in (
    'pending', 'assigned', 'dispatched', 'in_transit', 'delivered', 'failed', 'returned'
  )),
  constraint direct_order_deliveries_charge_check check (delivery_charge_snapshot >= 0)
);

-- One delivery record per order.
create unique index if not exists idx_direct_order_deliveries_order on direct_order_deliveries (direct_order_id);
create index if not exists idx_direct_order_deliveries_dispatch on direct_order_deliveries (dispatch_status);
create index if not exists idx_direct_order_deliveries_assigned on direct_order_deliveries (assigned_to);

-- RLS is applied in migration 036.
