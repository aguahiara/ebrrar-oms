// Direct-order service contracts. Server-only: uses the service-role client
// because the direct_orders family is RLS service-role-only (migration 036).
//
// Activity 3 provides the foundational, compile-safe contracts only:
//   • generateOrderReference — thin, transaction-safe wrapper over the DB
//     function next_direct_order_reference (NO application-side row count).
//   • fetchDirectOrderById   — a basic read used by later activities.
// Full submission, approval/explosion, payment and dispatch flows are built in
// later activities on top of the pure planners (lib/combos.ts, lib/pricing.ts).

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { DirectOrder } from "@/lib/direct-order-types";

/**
 * Generate the next DCO-YYYYMMDD-NNNN reference for a service day.
 * Delegates to the transaction-safe DB function so concurrent submissions never
 * collide. Never derive references from a row count.
 * @param serviceDay YYYY-MM-DD
 */
export async function generateOrderReference(serviceDay: string): Promise<string> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase.rpc("next_direct_order_reference", {
    p_service_day: serviceDay,
  });
  if (error) throw new Error(`Failed to generate order reference: ${error.message}`);
  if (typeof data !== "string" || data.length === 0) {
    throw new Error("Order reference generator returned no value.");
  }
  return data;
}

/** Read a single direct order by id (service-role). */
export async function fetchDirectOrderById(id: string): Promise<DirectOrder | null> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_orders")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load direct order: ${error.message}`);
  return (data as DirectOrder | null) ?? null;
}
