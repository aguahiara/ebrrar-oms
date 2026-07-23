// Direct-customer (individual) service. Server-only: uses the service-role
// client because the direct_customers table is RLS service-role-only
// (migration 036). Individuals are NEVER inserted into the corporate `customer`
// table. Deduplication is by normalised mobile number.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { normaliseEmail, normaliseMobile } from "@/lib/mobile-normalisation";
import type { DirectCustomer } from "@/lib/direct-order-types";

export type UpsertDirectCustomerInput = {
  full_name: string;
  mobile_raw: string;
  email?: string | null;
  default_address?: string | null;
  default_delivery_zone_id?: string | null;
  source?: "public" | "staff";
  created_by?: string | null;
};

/**
 * Find an active direct customer by mobile, or create one. Returns the resolved
 * record. Throws if the mobile number is invalid (validate before calling).
 */
export async function upsertDirectCustomer(
  input: UpsertDirectCustomerInput,
): Promise<DirectCustomer> {
  const norm = normaliseMobile(input.mobile_raw);
  if (!norm.ok) {
    throw new Error(`Invalid mobile number (${norm.reason}): ${input.mobile_raw}`);
  }

  const supabase = createSupabaseServiceClient();

  const { data: existing, error: findError } = await supabase
    .from("direct_customers")
    .select("*")
    .eq("mobile_normalized", norm.normalized)
    .neq("status", "merged")
    .maybeSingle();
  if (findError) throw new Error(`Failed to look up direct customer: ${findError.message}`);
  if (existing) return existing as DirectCustomer;

  const { data, error } = await supabase
    .from("direct_customers")
    .insert({
      full_name: input.full_name.trim(),
      mobile_raw: norm.raw,
      mobile_normalized: norm.normalized,
      email: input.email ?? null,
      email_normalized: normaliseEmail(input.email),
      default_address: input.default_address ?? null,
      default_delivery_zone_id: input.default_delivery_zone_id ?? null,
      source: input.source ?? "public",
      created_by: input.created_by ?? null,
    })
    .select("*")
    .single();
  if (error || !data) {
    throw new Error(`Failed to create direct customer: ${error?.message ?? "unknown error"}`);
  }
  return data as DirectCustomer;
}

/** Look up an active direct customer by (already-entered) mobile number. */
export async function findDirectCustomerByMobile(
  mobileRaw: string,
): Promise<DirectCustomer | null> {
  const norm = normaliseMobile(mobileRaw);
  if (!norm.ok) return null;

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_customers")
    .select("*")
    .eq("mobile_normalized", norm.normalized)
    .neq("status", "merged")
    .maybeSingle();
  if (error) throw new Error(`Failed to look up direct customer: ${error.message}`);
  return (data as DirectCustomer | null) ?? null;
}
