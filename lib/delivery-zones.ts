// Delivery-zone administration service. Server-only, service-role.
// No delivery fees are invented — fees are entered by staff (default 0 allowed).

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { DeliveryZone } from "@/lib/direct-order-types";
import {
  firstFailure,
  validateName,
  validateNonNegativeFee,
  type ValidationResult,
} from "@/lib/direct-config-validation";

function ensure(result: ValidationResult) {
  if (!result.ok) throw new Error(result.error);
}

export type CreateDeliveryZoneInput = {
  name: string;
  description?: string | null;
  default_delivery_charge?: number;
  currency?: string;
  status?: "active" | "inactive";
  sort_order?: number;
  created_by?: string | null;
};

export async function fetchDeliveryZones(activeOnly = false): Promise<DeliveryZone[]> {
  const supabase = createSupabaseServiceClient();
  let query = supabase.from("delivery_zones").select("*").order("sort_order").order("name");
  if (activeOnly) query = query.eq("status", "active");
  const { data, error } = await query;
  if (error) throw new Error(`Failed to load delivery zones: ${error.message}`);
  return (data ?? []) as DeliveryZone[];
}

export async function createDeliveryZone(input: CreateDeliveryZoneInput): Promise<DeliveryZone> {
  ensure(
    firstFailure(
      validateName(input.name, "Zone name"),
      validateNonNegativeFee(input.default_delivery_charge ?? 0),
    ),
  );
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("delivery_zones")
    .insert({
      name: input.name.trim(),
      description: input.description ?? null,
      default_delivery_charge: input.default_delivery_charge ?? 0,
      currency: input.currency?.trim() || "NGN",
      status: input.status ?? "active",
      sort_order: input.sort_order ?? 0,
      created_by: input.created_by ?? null,
    })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") throw new Error(`A zone named "${input.name.trim()}" already exists.`);
    throw new Error(`Failed to create delivery zone: ${error?.message ?? "unknown"}`);
  }
  return data as DeliveryZone;
}

export type UpdateDeliveryZoneInput = Partial<
  Pick<
    CreateDeliveryZoneInput,
    "name" | "description" | "default_delivery_charge" | "currency" | "status" | "sort_order"
  >
> & { updated_by?: string | null };

export async function updateDeliveryZone(
  id: string,
  patch: UpdateDeliveryZoneInput,
): Promise<DeliveryZone> {
  if (patch.name !== undefined) ensure(validateName(patch.name, "Zone name"));
  if (patch.default_delivery_charge !== undefined)
    ensure(validateNonNegativeFee(patch.default_delivery_charge));

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("delivery_zones")
    .update({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.default_delivery_charge !== undefined
        ? { default_delivery_charge: patch.default_delivery_charge }
        : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency?.trim() || "NGN" } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.sort_order !== undefined ? { sort_order: patch.sort_order } : {}),
      updated_at: new Date().toISOString(),
      updated_by: patch.updated_by ?? null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update delivery zone: ${error?.message ?? "unknown"}`);
  return data as DeliveryZone;
}

/** Deactivate rather than hard-delete (zones may be referenced by orders/links). */
export async function deactivateDeliveryZone(id: string): Promise<DeliveryZone> {
  return updateDeliveryZone(id, { status: "inactive" });
}
