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
import { fetchMenuItemsForWeeks } from "@/lib/menu-catalog";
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

/** A single ordering link plus its delivery-zone ids (for the edit form). */
export async function fetchOrderingLinkWithZones(
  id: string,
): Promise<{ link: DirectOrderLink; zone_ids: string[] } | null> {
  const supabase = createSupabaseServiceClient();
  const { data: link, error } = await supabase
    .from("direct_order_links")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load ordering link: ${error.message}`);
  if (!link) return null;
  const { data: zones } = await supabase
    .from("direct_order_link_zones")
    .select("delivery_zone_id")
    .eq("direct_order_link_id", id);
  return { link: link as DirectOrderLink, zone_ids: (zones ?? []).map((z) => z.delivery_zone_id as string) };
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
  // New links ALWAYS start inactive; the token is a fresh secret. The link and
  // its zone associations are written atomically (migration 040) — invalid or
  // duplicate zones roll the whole create back.
  const { data: newId, error } = await supabase.rpc("create_ordering_link_config", {
    p_link: {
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
    },
    p_zone_ids: input.delivery_zone_ids ?? [],
  });
  if (error || !newId) throw new Error(`Failed to create ordering link: ${error?.message ?? "unknown"}`);

  const { data } = await supabase.from("direct_order_links").select("*").eq("id", newId).single();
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
  // Link fields + zone associations updated atomically (migration 040/041).
  // Presence-based: a key OMITTED from p_link is left unchanged; a key present
  // with null CLEARS that optional field. undefined values are dropped by JSON
  // serialisation (→ omitted → kept); null is preserved (→ cleared).
  // p_zone_ids = null leaves zones untouched; an array replaces them. Invalid or
  // duplicate zones roll the whole update back (prior state kept).
  const { error } = await supabase.rpc("update_ordering_link_config", {
    p_link_id: id,
    p_link: {
      name: patch.name?.trim(),
      location: patch.location,
      service_date_from: patch.service_date_from,
      service_date_to: patch.service_date_to,
      retail_price_list_id: patch.retail_price_list_id,
      ordering_cutoff: patch.ordering_cutoff,
      expires_at: patch.expires_at,
      daily_order_limit: patch.daily_order_limit,
      total_order_limit: patch.total_order_limit,
      updated_by: patch.updated_by,
    },
    p_zone_ids: patch.delivery_zone_ids ?? null,
  });
  if (error) throw new Error(`Failed to update ordering link: ${error.message}`);

  const { data } = await supabase.from("direct_order_links").select("*").eq("id", id).single();
  return data as DirectOrderLink;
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

  const weeks = link.service_date_from
    ? enumerateServiceDates(
        link.service_date_from as string,
        (link.service_date_to as string | null) ?? (link.service_date_from as string),
      ).weeks
    : [];

  // 2. Retail price list: the link's list, else the active default. Must exist,
  //    be active, and not be past its effective_to.
  const priceListId = (link.retail_price_list_id as string | null) ?? null;
  let resolvedListId: string | null = priceListId;
  let priceListPresent = false;
  let priceListActiveAndCurrent = false;
  {
    const today = new Date().toISOString().slice(0, 10);
    if (priceListId) {
      const { data: list } = await supabase
        .from("retail_price_lists")
        .select("id, status, effective_to")
        .eq("id", priceListId)
        .maybeSingle();
      priceListPresent = !!list;
      priceListActiveAndCurrent =
        list?.status === "active" && (!list.effective_to || (list.effective_to as string) >= today);
    } else {
      const { data: dflt } = await supabase
        .from("retail_price_lists")
        .select("id, status, effective_to")
        .eq("is_default", true)
        .eq("status", "active")
        .limit(1)
        .maybeSingle();
      resolvedListId = (dflt?.id as string | null) ?? null;
      priceListPresent = !!dflt;
      priceListActiveAndCurrent = !!dflt && (!dflt.effective_to || (dflt.effective_to as string) >= today);
    }
  }

  // 3. Main/soup menu items for the link's dates must all be priced.
  const menuItems = await fetchMenuItemsForWeeks(weeks);
  const weekItemIds = new Set(menuItems.map((i) => i.id));
  const pricedMenuItemIds = new Set<string>();
  if (resolvedListId && menuItems.length > 0) {
    const { data: mp } = await supabase
      .from("retail_prices")
      .select("menu_item_id")
      .eq("retail_price_list_id", resolvedListId)
      .eq("priceable_type", "menu_item")
      .eq("is_available_for_direct", true)
      .in("menu_item_id", [...weekItemIds]);
    for (const p of mp ?? []) if (p.menu_item_id) pricedMenuItemIds.add(p.menu_item_id as string);
  }
  const unpricedMenuItems = menuItems.filter((i) => !pricedMenuItemIds.has(i.id)).map((i) => i.canonical_name);
  const allMainSoupItemsPriced = menuItems.length === 0 || unpricedMenuItems.length === 0;

  // 4. Standalone components priced: active menu_components lacking an available price.
  const { data: activeComponents } = await supabase
    .from("menu_components")
    .select("id, name, meal_category_id, default_operational_treatment")
    .eq("status", "active");
  const componentIds = (activeComponents ?? []).map((c) => c.id as string);
  const pricedComponentIds = new Set<string>();
  if (resolvedListId && componentIds.length > 0) {
    const { data: prices } = await supabase
      .from("retail_prices")
      .select("menu_component_id")
      .eq("retail_price_list_id", resolvedListId)
      .eq("is_available_for_direct", true)
      .in("menu_component_id", componentIds);
    for (const p of prices ?? []) if (p.menu_component_id) pricedComponentIds.add(p.menu_component_id as string);
  }
  const unpricedComponents = (activeComponents ?? [])
    .filter((c) => !pricedComponentIds.has(c.id as string))
    .map((c) => c.name as string);
  const allStandaloneComponentsPriced = componentIds.length === 0 || unpricedComponents.length === 0;

  // 5. Active combos must have a valid price (> 0).
  const { data: activeCombos } = await supabase
    .from("direct_combos")
    .select("id, name, fixed_price")
    .eq("status", "active");
  const unpricedCombos = (activeCombos ?? [])
    .filter((c) => Number(c.fixed_price) <= 0)
    .map((c) => c.name as string);
  const allCombosPriced = unpricedCombos.length === 0;

  // 6. Combo components active + structured menu items available for the dates.
  const { data: comboComps } = await supabase
    .from("direct_combo_components")
    .select("name_snapshot, menu_component_id, menu_item_id, direct_combos!inner(status)")
    ;
  const isComboActive = (c: { direct_combos: unknown }) => {
    const combo = Array.isArray(c.direct_combos) ? c.direct_combos[0] : c.direct_combos;
    return combo && typeof combo === "object" && "status" in combo ? combo.status === "active" : false;
  };
  const activeSet = new Set(componentIds);
  const inactiveComboComponents = (comboComps ?? [])
    .filter((c) => isComboActive(c) && c.menu_component_id && !activeSet.has(c.menu_component_id as string))
    .map((c) => c.name_snapshot as string);
  const allComboComponentsActive = inactiveComboComponents.length === 0;

  const comboItemsOutOfRange = (comboComps ?? [])
    .filter((c) => isComboActive(c) && c.menu_item_id && weeks.length > 0 && !weekItemIds.has(c.menu_item_id as string))
    .map((c) => c.name_snapshot as string);
  const comboItemsAvailableForDates = comboItemsOutOfRange.length === 0;

  // 7. Delivery config: associated zones must all be active (none = pickup-only, valid).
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

  // 9. Unmapped production-counted components (kitchen/protein treatment, no mapping).
  const unmappedComponents = (activeComponents ?? [])
    .filter(
      (c) =>
        c.default_operational_treatment !== "addon_summary" && c.meal_category_id === null,
    )
    .map((c) => c.name as string);

  return evaluateOrderingLinkReadiness({
    menuResolvesForAllDates,
    datesWithoutMenu,
    priceListPresent,
    priceListActiveAndCurrent,
    allMainSoupItemsPriced,
    unpricedMenuItems,
    allStandaloneComponentsPriced,
    unpricedComponents,
    allCombosPriced,
    unpricedCombos,
    allComboComponentsActive,
    inactiveComboComponents,
    comboItemsAvailableForDates,
    comboItemsOutOfRange,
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
