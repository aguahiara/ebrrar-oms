// Managed public ordering-link administration. Server-only, service-role.
// New links default to INACTIVE and can only be activated once the
// configuration-readiness check has no hard failures. The public token is a
// high-entropy secret (never an internal id); the public-facing page is NOT
// built in this activity.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { DirectOrderLink } from "@/lib/direct-order-types";
import {
  generateOrderingLinkSlug,
  generateOrderingLinkToken,
} from "@/lib/ordering-link-token";
import {
  evaluateOrderingLinkReadiness,
  type PortionProfileStatus,
  type ReadinessSummary,
} from "@/lib/ordering-link-readiness";
import { enumerateServiceDates } from "@/lib/ordering-link-dates";
import { NEW_ORDERING_LINK_STATUS } from "@/lib/ordering-links-constants";
import {
  firstFailure,
  validateCutoff,
  validateEffectiveDateRange,
  validateName,
  type ValidationResult,
} from "@/lib/direct-config-validation";

function ensure(result: ValidationResult) {
  if (!result.ok) throw new Error(result.error);
}

export { NEW_ORDERING_LINK_STATUS };

export type CreateOrderingLinkInput = {
  name: string;
  location?: string | null;
  service_date_from?: string | null;
  service_date_to?: string | null;
  retail_price_list_id?: string | null;
  ordering_cutoff?: string | null;
  expires_at?: string | null;
  daily_order_limit?: number | null;
  total_order_limit?: number | null;
  delivery_zone_ids?: string[];
  created_by?: string | null;
};

export async function fetchOrderingLinks(): Promise<DirectOrderLink[]> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_order_links")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Failed to load ordering links: ${error.message}`);
  return (data ?? []) as DirectOrderLink[];
}

export async function createOrderingLink(input: CreateOrderingLinkInput): Promise<DirectOrderLink> {
  ensure(validateName(input.name, "Link name"));
  if (input.service_date_from) {
    ensure(
      validateEffectiveDateRange(input.service_date_from, input.service_date_to ?? null),
    );
  }
  ensure(firstFailure(validateCutoff(input.ordering_cutoff), validateCutoff(input.expires_at)));

  const supabase = createSupabaseServiceClient();
  // New links ALWAYS start inactive; the token is a fresh secret.
  const { data, error } = await supabase
    .from("direct_order_links")
    .insert({
      name: input.name.trim(),
      token: generateOrderingLinkToken(),
      slug: generateOrderingLinkSlug(input.name),
      status: NEW_ORDERING_LINK_STATUS,
      location: input.location ?? null,
      service_date_from: input.service_date_from ?? null,
      service_date_to: input.service_date_to ?? null,
      retail_price_list_id: input.retail_price_list_id ?? null,
      ordering_cutoff: input.ordering_cutoff ?? null,
      expires_at: input.expires_at ?? null,
      daily_order_limit: input.daily_order_limit ?? null,
      total_order_limit: input.total_order_limit ?? null,
      created_by: input.created_by ?? null,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to create ordering link: ${error?.message ?? "unknown"}`);

  await replaceLinkZones(data.id as string, input.delivery_zone_ids ?? []);
  return data as DirectOrderLink;
}

export type UpdateOrderingLinkInput = Partial<CreateOrderingLinkInput> & { updated_by?: string | null };

export async function updateOrderingLink(
  id: string,
  patch: UpdateOrderingLinkInput,
): Promise<DirectOrderLink> {
  if (patch.name !== undefined) ensure(validateName(patch.name, "Link name"));
  if (patch.service_date_from !== undefined) {
    ensure(validateEffectiveDateRange(patch.service_date_from ?? "", patch.service_date_to ?? null));
  }
  if (patch.ordering_cutoff !== undefined) ensure(validateCutoff(patch.ordering_cutoff));
  if (patch.expires_at !== undefined) ensure(validateCutoff(patch.expires_at));

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_order_links")
    .update({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.location !== undefined ? { location: patch.location } : {}),
      ...(patch.service_date_from !== undefined ? { service_date_from: patch.service_date_from } : {}),
      ...(patch.service_date_to !== undefined ? { service_date_to: patch.service_date_to } : {}),
      ...(patch.retail_price_list_id !== undefined
        ? { retail_price_list_id: patch.retail_price_list_id }
        : {}),
      ...(patch.ordering_cutoff !== undefined ? { ordering_cutoff: patch.ordering_cutoff } : {}),
      ...(patch.expires_at !== undefined ? { expires_at: patch.expires_at } : {}),
      ...(patch.daily_order_limit !== undefined ? { daily_order_limit: patch.daily_order_limit } : {}),
      ...(patch.total_order_limit !== undefined ? { total_order_limit: patch.total_order_limit } : {}),
      updated_at: new Date().toISOString(),
      updated_by: patch.updated_by ?? null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update ordering link: ${error?.message ?? "unknown"}`);

  if (patch.delivery_zone_ids !== undefined) {
    await replaceLinkZones(id, patch.delivery_zone_ids);
  }
  return data as DirectOrderLink;
}

async function replaceLinkZones(linkId: string, zoneIds: string[]): Promise<void> {
  const supabase = createSupabaseServiceClient();
  await supabase.from("direct_order_link_zones").delete().eq("direct_order_link_id", linkId);
  if (zoneIds.length === 0) return;
  const rows = [...new Set(zoneIds)].map((z) => ({
    direct_order_link_id: linkId,
    delivery_zone_id: z,
  }));
  const { error } = await supabase.from("direct_order_link_zones").insert(rows);
  if (error) throw new Error(`Failed to set link delivery zones: ${error.message}`);
}

// ─── Readiness gathering (facts → pure evaluator) ─────────────────────────────

export async function gatherOrderingLinkReadiness(id: string): Promise<ReadinessSummary> {
  const supabase = createSupabaseServiceClient();

  const { data: link, error } = await supabase
    .from("direct_order_links")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load link: ${error.message}`);
  if (!link) throw new Error("Ordering link not found.");

  // 1. Menu resolves for the selected date range (exact week, no fallback).
  let menuResolvesForAllDates = false;
  const datesWithoutMenu: string[] = [];
  if (link.service_date_from) {
    const enumd = enumerateServiceDates(
      link.service_date_from as string,
      (link.service_date_to as string | null) ?? (link.service_date_from as string),
    );
    if (enumd.weeks.length > 0) {
      const { data: versions } = await supabase
        .from("menu_version")
        .select("service_week_start")
        .is("customer_id", null)
        .eq("status", "Published")
        .in("service_week_start", enumd.weeks);
      const published = new Set((versions ?? []).map((v) => v.service_week_start as string));
      for (const d of enumd.dates) {
        if (!published.has(d.serviceWeekStart)) datesWithoutMenu.push(d.date);
      }
      menuResolvesForAllDates = datesWithoutMenu.length === 0;
    }
  }

  // 2. Active default retail price list (link's list if set, else a global default).
  const priceListId = (link.retail_price_list_id as string | null) ?? null;
  let activeDefaultPriceListExists = false;
  if (priceListId) {
    const { data: list } = await supabase
      .from("retail_price_lists")
      .select("status")
      .eq("id", priceListId)
      .maybeSingle();
    activeDefaultPriceListExists = list?.status === "active";
  } else {
    const { count } = await supabase
      .from("retail_price_lists")
      .select("id", { count: "exact", head: true })
      .eq("is_default", true)
      .eq("status", "active");
    activeDefaultPriceListExists = (count ?? 0) > 0;
  }

  // 3. Selected items priced: active menu_components lacking an available price.
  const { data: activeComponents } = await supabase
    .from("menu_components")
    .select("id, name, meal_category_id, default_operational_treatment")
    .eq("status", "active");
  const componentIds = (activeComponents ?? []).map((c) => c.id as string);
  const pricedComponentIds = new Set<string>();
  if (priceListId && componentIds.length > 0) {
    const { data: prices } = await supabase
      .from("retail_prices")
      .select("menu_component_id")
      .eq("retail_price_list_id", priceListId)
      .eq("is_available_for_direct", true)
      .in("menu_component_id", componentIds);
    for (const p of prices ?? []) if (p.menu_component_id) pricedComponentIds.add(p.menu_component_id as string);
  }
  const unpricedItems = (activeComponents ?? [])
    .filter((c) => !pricedComponentIds.has(c.id as string))
    .map((c) => c.name as string);
  const allSelectedItemsPriced = componentIds.length > 0 && unpricedItems.length === 0;

  // 4. Combo components active: any active combo referencing an inactive component.
  const { data: comboComps } = await supabase
    .from("direct_combo_components")
    .select("name_snapshot, menu_component_id, direct_combos!inner(status)")
    .not("menu_component_id", "is", null);
  // A combo component is "inactive" when its referenced menu_component is not in
  // the active set (any active combo pointing at a deactivated component).
  const activeSet = new Set(componentIds);
  const inactiveComboComponents = (comboComps ?? [])
    .filter((c) => {
      const combo = Array.isArray(c.direct_combos) ? c.direct_combos[0] : c.direct_combos;
      const comboActive = combo && typeof combo === "object" && "status" in combo
        ? combo.status === "active"
        : false;
      return comboActive && c.menu_component_id && !activeSet.has(c.menu_component_id as string);
    })
    .map((c) => c.name_snapshot as string);
  const allComboComponentsActive = inactiveComboComponents.length === 0;

  // 5. Delivery config: associated zones must all be active (none = pickup-only, valid).
  const { data: linkZones } = await supabase
    .from("direct_order_link_zones")
    .select("delivery_zone_id, delivery_zones!inner(status)")
    .eq("direct_order_link_id", id);
  const deliveryConfigValid = (linkZones ?? []).every((z) => {
    const zone = Array.isArray(z.delivery_zones) ? z.delivery_zones[0] : z.delivery_zones;
    return zone && typeof zone === "object" && "status" in zone ? zone.status === "active" : false;
  });

  // 6. Cutoff valid.
  const cutoffValid = validateCutoff((link.ordering_cutoff as string | null) ?? null).ok;

  // 7. Direct Customers portion profile status.
  const { data: dcCustomer } = await supabase
    .from("customer")
    .select("id")
    .eq("display_name", "Direct Customers")
    .maybeSingle();
  let portionProfileStatus: PortionProfileStatus = "None";
  if (dcCustomer?.id) {
    const { data: profile } = await supabase
      .from("portion_profiles")
      .select("status")
      .eq("customer_id", dcCustomer.id)
      .in("status", ["Active", "Draft"])
      .order("status")
      .limit(1)
      .maybeSingle();
    if (profile?.status) portionProfileStatus = profile.status as PortionProfileStatus;
  }

  // 8. Unmapped production-counted components (kitchen/protein treatment, no mapping).
  const unmappedComponents = (activeComponents ?? [])
    .filter(
      (c) =>
        c.default_operational_treatment !== "addon_summary" && c.meal_category_id === null,
    )
    .map((c) => c.name as string);

  return evaluateOrderingLinkReadiness({
    menuResolvesForAllDates,
    datesWithoutMenu,
    activeDefaultPriceListExists,
    allSelectedItemsPriced,
    unpricedItems,
    allComboComponentsActive,
    inactiveComboComponents,
    deliveryConfigValid,
    cutoffValid,
    portionProfileStatus,
    unmappedComponents,
  });
}

/** Activate a link only when readiness has no hard failures. */
export async function activateOrderingLink(id: string): Promise<{ link: DirectOrderLink; readiness: ReadinessSummary }> {
  const readiness = await gatherOrderingLinkReadiness(id);
  if (!readiness.canActivate) {
    throw new Error(
      `Cannot activate — configuration incomplete: ${readiness.failures.join(" ")}`,
    );
  }
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_order_links")
    .update({ status: "active", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to activate link: ${error?.message ?? "unknown"}`);
  return { link: data as DirectOrderLink, readiness };
}

export async function deactivateOrderingLink(id: string): Promise<DirectOrderLink> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_order_links")
    .update({ status: "inactive", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to deactivate link: ${error?.message ?? "unknown"}`);
  return data as DirectOrderLink;
}
