-- 036 — Direct Customer Ordering: Row Level Security.
--
-- Posture (stricter than the operational-table dev posture on purpose):
--   • RLS enabled on every direct-ordering table.
--   • SERVICE-ROLE-ONLY for all access (SELECT + writes). No anon SELECT, no
--     anon INSERT anywhere — public users never touch these tables directly.
--   • Internal staff access goes through API route handlers that call
--     getAppSession() + hasPermission() and then use createSupabaseServiceClient()
--     (see lib/supabase-server.ts). Public submissions will later use a
--     server-only API + the service-role client with server-side validation.
--
-- Why service-role-only even for catalogue tables (combos, prices, zones):
--   retail prices and combo availability are commercial data and must not be
--   publicly enumerable. The public order page will read a curated, validated
--   projection through the future server API rather than the raw tables. This
--   follows migration 010's "Service role manages X" convention and tightens
--   security beyond the open-SELECT dev posture used by 025/029/030.
--
-- Idempotent: RLS enable is a no-op if already on; policies are created only
-- when absent.

do $$
declare
  t text;
  tables text[] := array[
    'menu_components',
    'delivery_zones',
    'direct_combos',
    'direct_combo_components',
    'retail_price_lists',
    'retail_prices',
    'direct_customers',
    'direct_order_links',
    'direct_order_reference_counters',
    'direct_orders',
    'direct_order_items',
    'direct_order_item_components',
    'direct_order_component_lines',
    'direct_order_status_history',
    'direct_order_payments',
    'direct_order_deliveries'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security;', t);

    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t
        and policyname = 'Service role manages direct ordering'
    ) then
      execute format($f$
        create policy "Service role manages direct ordering" on public.%I
          for all
          using (auth.role() = 'service_role')
          with check (auth.role() = 'service_role');
      $f$, t);
    end if;

    -- Explicit table privileges for the server-side service role. Migrations run
    -- as the `postgres` role; the table default-privileges that auto-grant the
    -- API roles are configured only for `supabase_admin` on some (esp. local)
    -- stacks, so `service_role` would otherwise have no DML here. We grant it
    -- explicitly so the module behaves identically on local and hosted stacks.
    -- anon and authenticated are deliberately granted NOTHING — they are denied
    -- by both the absence of privileges and the service-role-only policy above,
    -- and reach curated data only through the future server-only API.
    execute format('grant select, insert, update, delete on public.%I to service_role;', t);
  end loop;
end $$;
