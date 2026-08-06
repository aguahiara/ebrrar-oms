-- 044 — Security hardening: revoke ALL anon table privileges on corporate tables.
--
-- WHY
-- ---
-- Migration 042 granted the `anon` role SELECT/INSERT/UPDATE/DELETE on the
-- corporate operational tables because the server-side data layer
-- (lib/supabase.ts singleton) authenticated as `anon`. But the anon key is
-- PUBLIC (NEXT_PUBLIC_SUPABASE_ANON_KEY), so those grants let an UNAUTHENTICATED
-- browser write corporate/production data directly through PostgREST — an
-- Activity 8A audit confirmed anon could INSERT into customer / menu_version /
-- order_batch / order_line.
--
-- THE FIX (two parts, deployed together)
-- --------------------------------------
-- 1. lib/supabase.ts is converted to a SERVER-ONLY service-role client, so every
--    server-side corporate read/write now runs as the trusted `service_role`
--    (which already holds full grants from migration 042 and bypasses RLS in
--    trusted server code only).
-- 2. This migration REVOKES every anon privilege on those tables. The browser
--    never queries tables directly — all access is through permission-guarded
--    server API routes — so anon genuinely requires NO table access. Login goes
--    through GoTrue (no table grants needed); profile/role reads use the
--    `authenticated` cookie client (unchanged); published-menu reads happen
--    server-side via service_role.
--
-- RESULT: an unauthenticated browser can create/change/delete NOTHING via the
-- Data API. RLS is unchanged. `authenticated` retains only its narrow SELECT
-- grants (auth/session). Direct-order commercial/payment/production tables were
-- never granted to anon/authenticated and remain service-role-only.
--
-- Additive, idempotent (REVOKE of an absent grant is a no-op), does not rewrite
-- migration 042. Mirrored byte-identically under sql/ and supabase/migrations/.

do $$
begin
  revoke all on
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
  from anon;
end $$;
