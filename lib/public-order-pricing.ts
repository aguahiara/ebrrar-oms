// Pure server-side pricing + assembly for public direct orders. No DB import.
// The public browser sends only item/combo IDs + quantities — NEVER prices.
// The server resolves every price from the link's price list here, recomputes
// all totals, and rejects unpriced / unavailable / tampered selections. The same
// functions are unit tested with in-memory resolvers.

import { computeOrderTotals, round2, type OrderTotals } from "./pricing";
import type { ComponentType, OperationalTreatment, SourceKind } from "./direct-order-types";

export const MAX_ITEM_QUANTITY = 50;
export const MAX_COMPONENT_QUANTITY = 50;

export type CartComponent = {
  component_type: ComponentType;
  source_kind: SourceKind;
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
  cut?: string | null;
  size?: string | null;
  subtype?: string | null;
  quantity: number;
};

export type CartItem = {
  item_type: "combo" | "custom_meal" | "standalone_item";
  combo_id?: string | null;
  quantity: number;
  /** For custom_meal / standalone_item only. Ignored for combo (server loads it). */
  components?: CartComponent[];
};

export type ResolvedComponent = {
  component_type: ComponentType;
  source_kind: SourceKind;
  menu_item_id: string | null;
  menu_component_id: string | null;
  name_snapshot: string;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  retail_price_id: string | null;
  is_priced: boolean;
  operational_treatment: OperationalTreatment;
};

export type ResolvedItem = {
  item_type: CartItem["item_type"];
  direct_combo_id: string | null;
  name_snapshot: string;
  price_source: "combo_fixed" | "component_sum";
  quantity: number;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  components: ResolvedComponent[];
};

export type PriceKey = {
  kind: SourceKind;
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
};

export type CatalogueResolvers = {
  /** Active retail price for an item, or null if none/unavailable. */
  resolvePrice: (key: PriceKey) => { unit_price: number; retail_price_id: string } | null;
  /** Combo definition + its structured components, or null if missing/inactive. */
  resolveCombo: (
    comboId: string,
  ) => {
    name: string;
    fixed_price: number;
    active: boolean;
    components: Array<{
      component_type: ComponentType;
      source_kind: SourceKind;
      menu_item_id: string | null;
      menu_component_id: string | null;
      name_snapshot: string;
      quantity: number;
      cut: string | null;
      size: string | null;
      subtype: string | null;
      operational_treatment: OperationalTreatment;
    }>;
  } | null;
  isComponentActive: (menuComponentId: string) => boolean;
  isMenuItemAvailable: (menuItemId: string) => boolean;
  /** Display name for a priced reference (for the snapshot). */
  nameFor: (key: PriceKey) => string;
};

export type BuildResult =
  | { ok: true; items: ResolvedItem[]; subtotal: number }
  | { ok: false; errors: string[] };

function validQty(q: unknown, max: number): boolean {
  const n = Number(q);
  return Number.isInteger(n) && n >= 1 && n <= max;
}

/** Resolve + price every cart item server-side; collect any blocking errors. */
export function buildPublicOrderItems(cart: CartItem[], r: CatalogueResolvers): BuildResult {
  const errors: string[] = [];
  const items: ResolvedItem[] = [];

  if (!Array.isArray(cart) || cart.length === 0) {
    return { ok: false, errors: ["Your order is empty."] };
  }

  for (const item of cart) {
    if (!validQty(item.quantity, MAX_ITEM_QUANTITY)) {
      errors.push(`Invalid quantity (must be 1–${MAX_ITEM_QUANTITY}).`);
      continue;
    }

    if (item.item_type === "combo") {
      const combo = item.combo_id ? r.resolveCombo(item.combo_id) : null;
      if (!combo || !combo.active) {
        errors.push("A selected combo is no longer available.");
        continue;
      }
      if (combo.fixed_price <= 0) {
        errors.push(`"${combo.name}" has no valid price.`);
        continue;
      }
      const unit = round2(combo.fixed_price);
      items.push({
        item_type: "combo",
        direct_combo_id: item.combo_id ?? null,
        name_snapshot: combo.name,
        price_source: "combo_fixed",
        quantity: item.quantity,
        unit_price_snapshot: unit,
        line_total_snapshot: round2(unit * item.quantity),
        // Combo components are structured & immutable; their cost is inside the
        // fixed price (is_priced = false).
        components: combo.components.map((c) => ({
          component_type: c.component_type,
          source_kind: c.source_kind,
          menu_item_id: c.menu_item_id,
          menu_component_id: c.menu_component_id,
          name_snapshot: c.name_snapshot,
          quantity: c.quantity,
          cut: c.cut,
          size: c.size,
          subtype: c.subtype,
          unit_price_snapshot: 0,
          line_total_snapshot: 0,
          retail_price_id: null,
          is_priced: false,
          operational_treatment: c.operational_treatment,
        })),
      });
      continue;
    }

    // custom_meal / standalone_item — every component is independently priced.
    const comps = item.components ?? [];
    if (comps.length === 0) {
      errors.push("A customised item has no components.");
      continue;
    }
    const resolved: ResolvedComponent[] = [];
    let itemHadError = false;
    for (const c of comps) {
      if (!validQty(c.quantity, MAX_COMPONENT_QUANTITY)) {
        errors.push(`Invalid component quantity (must be 1–${MAX_COMPONENT_QUANTITY}).`);
        itemHadError = true;
        continue;
      }
      const key: PriceKey = {
        kind: c.source_kind,
        menu_item_id: c.menu_item_id,
        menu_component_id: c.menu_component_id,
        protein_name: c.protein_name,
        swallow_name: c.swallow_name,
      };
      // Availability gates before pricing.
      if (c.source_kind === "menu_item" && c.menu_item_id && !r.isMenuItemAvailable(c.menu_item_id)) {
        errors.push(`"${r.nameFor(key)}" is not on the menu for this date.`);
        itemHadError = true;
        continue;
      }
      if (c.source_kind === "menu_component" && c.menu_component_id && !r.isComponentActive(c.menu_component_id)) {
        errors.push(`"${r.nameFor(key)}" is no longer available.`);
        itemHadError = true;
        continue;
      }
      const price = r.resolvePrice(key);
      if (!price) {
        errors.push(`"${r.nameFor(key)}" is not available for ordering.`);
        itemHadError = true;
        continue;
      }
      const unit = round2(price.unit_price);
      resolved.push({
        component_type: c.component_type,
        source_kind: c.source_kind,
        menu_item_id: c.menu_item_id ?? null,
        menu_component_id: c.menu_component_id ?? null,
        name_snapshot: r.nameFor(key),
        quantity: c.quantity,
        cut: c.cut ?? null,
        size: c.size ?? null,
        subtype: c.subtype ?? null,
        unit_price_snapshot: unit,
        line_total_snapshot: round2(unit * c.quantity),
        retail_price_id: price.retail_price_id,
        is_priced: true,
        operational_treatment: operationalTreatmentFor(c.component_type),
      });
    }
    if (itemHadError) continue;

    const unit = round2(resolved.reduce((s, c) => s + c.line_total_snapshot, 0));
    items.push({
      item_type: item.item_type,
      direct_combo_id: null,
      name_snapshot: resolved.map((c) => c.name_snapshot).join(" + ") || "Custom item",
      price_source: "component_sum",
      quantity: item.quantity,
      unit_price_snapshot: unit,
      line_total_snapshot: round2(unit * item.quantity),
      components: resolved,
    });
  }

  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };
  const subtotal = round2(items.reduce((s, i) => s + i.line_total_snapshot, 0));
  return { ok: true, items, subtotal };
}

/** Default operational treatment by category (drinks/extras are add-on summary). */
export function operationalTreatmentFor(t: ComponentType): OperationalTreatment {
  if (t === "protein") return "protein_line";
  if (t === "drink" || t === "extra") return "addon_summary";
  return "kitchen_line";
}

export type FinancialsInput = {
  subtotal: number;
  discountTotal?: number;
  taxRatePercent?: number;
  deliveryFee?: number;
};

/** Order-level totals (discount + tax default to zero). Delivery from the zone. */
export function computePublicOrderTotals(input: FinancialsInput): OrderTotals {
  return computeOrderTotals({
    subtotal: input.subtotal,
    discountTotal: input.discountTotal ?? 0,
    deliveryCharge: input.deliveryFee ?? 0,
    taxRatePercent: input.taxRatePercent ?? 0,
    amountPaid: 0,
  });
}
