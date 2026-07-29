-- 042 — Explicit Data API role grants for portability.
--
-- WHY THIS EXISTS
-- ---------------
-- Migrations 001–041 created their tables as the `postgres` role and relied on
-- the Supabase Data API "auto-expose" behaviour to make them reachable by the
-- browser-facing roles (`anon`, `authenticated`). The Supabase CLI default for
-- `auto_expose_new_tables` flipped to FALSE on 2026-05-30 (see supabase/
-- config.toml). Existing production was provisioned earlier and already carries
-- these grants, but a FRESH stack (local CLI ≥ 2.110, or a newly provisioned
-- cloud project) grants nothing — so login, profile/role loading, and menu
-- reads fail with "permission denied for table …".
--
-- This migration makes the grants EXPLICIT and PORTABLE. It is purely additive,
-- fully idempotent (GRANT is a no-op when already held), and changes NO table
-- data, NO RLS policy, and NO existing migration. RLS remains the row-level
-- authority; these grants only restore the table-level privilege the Data API
-- used to add implicitly.
--
-- ACCESS MODEL THIS REFLECTS (current, legitimate application patterns)
-- --------------------------------------------------------------------
-- • The server-side data layer (lib/*.ts imported by permission-guarded API
--   routes) uses the ANON key singleton (lib/supabase.ts) → PostgREST role
--   `anon`. It performs the corporate read/write operations (orders, menus,
--   customers, portioning, production). Those grants are replicated here for
--   `anon` exactly on the tables that layer touches — nothing more.
-- • The cookie/SSR client (lib/supabase-server.ts) → role `authenticated`, used
--   for session/auth reads (own profile + roles, RLS-gated). Granted SELECT on
--   the auth tables only.
-- • The SERVICE ROLE key is used exclusively in trusted server code for every
--   Direct Customer Ordering table (config, orders, payments, deliveries,
--   counters, RPCs). Those tables were already granted to `service_role` and
--   RLS-locked in migration 036, and the browser reaches them ONLY through the
--   curated application APIs. They are DELIBERATELY NOT granted to anon or
--   authenticated here.
--
-- NOTE (pre-existing posture, unchanged by this migration): most corporate
-- operational tables carry no RLS and are written server-side via the anon key;
-- this migration neither widens nor narrows that boundary — it only records the
-- grants explicitly so fresh environments behave like production. Tightening
-- that boundary (RLS / least-privilege) is a separate, deliberate effort.

do $$
begin
  -- ─── anon: corporate operational tables (server-side singleton CRUD) ─────────
  -- SELECT + INSERT + UPDATE + DELETE — the app is a full CRUD application over
  -- these via the anon key. RLS (where enabled) still governs row access.
  grant select, insert, update, delete on
    public.customer,
    public.customer_menu_item,
    public.customer_upload_config,
    public.order_batch,
    public.order_line,
    public.order_protein_lines,
    public.order_exception,
    public.dashboard_release,
    public.menu_version,
    public.menu_item,
    public.menu_item_alias,
    public.menu_assignment,
    public.protein_option,
    public.swallow_option,
    public.meal_categories,
    public.meal_category_mappings,
    public.portion_profiles,
    public.portion_components,
    public.portion_protein_rules,
    public.packaging_profiles,
    public.production_quantity_runs,
    public.production_quantity_lines,
    public.kitchen_calculation_assumptions
  to anon;

  -- ─── authenticated: auth/session tables (RLS-gated own rows) ─────────────────
  -- `customer` is included for the role→customer embed in getActiveRoleAssignments
  -- (role_assignments.select("…, customer:customer_id(display_name)")), which runs
  -- on the authenticated (cookie) client during session resolution.
  grant select on
    public.user_profiles,
    public.role_assignments,
    public.user_invitations,
    public.audit_events,
    public.customer
  to authenticated;

  -- ─── service_role: full access (trusted backend, never browser-exposed) ──────
  -- The Direct Customer Ordering server services use the SERVICE ROLE key for
  -- every operation, reading corporate tables (customer, portion profiles, menus,
  -- order_batch/line) as well as the direct_* family. Auto-expose previously gave
  -- service_role all privileges on all public tables; migration 036 only covered
  -- the direct_* tables. Restore the full grant explicitly so a fresh stack
  -- behaves like production. service_role bypasses RLS and is used only in trusted
  -- server code — this widens nothing that reaches the browser.
  grant all on all tables in schema public to service_role;
  grant all on all sequences in schema public to service_role;

  -- ─── DELIBERATELY NOT GRANTED to anon / authenticated ────────────────────────
  -- (service-role-only; reached only through curated application APIs)
  --   direct_orders, direct_order_items, direct_order_item_components,
  --   direct_order_component_lines, direct_order_deliveries, direct_order_payments,
  --   direct_order_status_history, direct_order_reference_counters,
  --   direct_combos, direct_combo_components, direct_customers,
  --   direct_order_links, direct_order_link_zones, delivery_zones,
  --   menu_components, retail_price_lists, retail_prices
  -- These were granted to service_role and RLS-locked in migration 036.
end $$;
