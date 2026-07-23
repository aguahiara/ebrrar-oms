-- 035 — Direct Customer Ordering: minimal, essential changes to EXISTING shared
-- pipeline tables. Deliberately tiny: everything retail lives in the direct_*
-- tables, and operational linkage lives on the direct side
-- (direct_order_component_lines), so order_line and order_batch stay unchanged.
--
-- Additive and idempotent.

-- ─── order_protein_lines.source: allow 'direct' ─────────────────────────────
-- Migration 029 created `source text not null default 'parsed'` with the allowed
-- set documented only in a comment (no CHECK constraint). Direct-order explosion
-- writes source = 'direct'. We add an explicit, named CHECK that includes the
-- existing values plus 'direct' — this both permits direct rows and tightens
-- integrity. Existing rows only ever hold 'parsed' | 'manual' | 'default', so the
-- constraint validates cleanly. Idempotent: only added when absent.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'order_protein_lines_source_check'
      and conrelid = 'public.order_protein_lines'::regclass
  ) then
    alter table public.order_protein_lines
      add constraint order_protein_lines_source_check
      check (source in ('parsed', 'manual', 'default', 'direct'));
  end if;
end $$;

-- ─── Deliberately NOT changed ────────────────────────────────────────────────
-- • order_line: no new columns. Direct orders reuse order_source = 'direct_customer'
--   (free text — no schema change), and component→line linkage is held in
--   direct_order_component_lines (migration 033). This keeps the corporate order
--   table free of retail concerns.
-- • order_batch: no new columns. Traceability is available via
--   direct_orders.order_batch_id (set at explosion) and channel = 'DirectCustomer'
--   (free text). A back-reference column was considered and rejected as it does
--   not materially improve integrity over the existing FK direction.
-- • dashboard_release: unchanged. The Direct Customers system customer is
--   released per service_day exactly like any corporate customer.
