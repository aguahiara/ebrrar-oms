// Pure retail pricing calculations for Direct Customer Ordering.
//
// No database import — these functions take already-fetched price data and
// return computed values, so the server can (and must) recalculate every price
// on submission and freeze an immutable snapshot. All money is rounded to 2 dp.
//
// Pricing hierarchy (per confirmed decisions):
//   1. Menu-version-specific active price override.
//   2. Active default retail price.
//   3. Otherwise: unavailable for direct ordering.
// Standard combos have a FIXED price independent of component totals; customers
// may add separately-priced extras on top.

import { round2 } from "./direct-order-types";
import type { SourceKind } from "./direct-order-types";

export { round2 };

// ─── Price resolution ─────────────────────────────────────────────────────────

/** A candidate retail price row flattened with its list metadata. */
export type RetailPriceCandidate = {
  id: string;
  priceable_type: SourceKind;
  menu_item_id: string | null;
  menu_component_id: string | null;
  protein_name: string | null;
  swallow_name: string | null;
  unit_price: number;
  is_available_for_direct: boolean;
  list_status: "draft" | "active" | "superseded";
  list_is_default: boolean;
  list_applicable_menu_version_id: string | null;
};

export type PriceableKey =
  | { kind: "menu_item"; menuItemId: string }
  | { kind: "menu_component"; menuComponentId: string }
  | { kind: "protein"; name: string }
  | { kind: "swallow"; name: string };

export type PriceResolution =
  | { ok: true; unitPrice: number; retailPriceId: string; via: "override" | "default" }
  | { ok: false; reason: "unavailable" };

function matchesKey(c: RetailPriceCandidate, key: PriceableKey): boolean {
  switch (key.kind) {
    case "menu_item":
      return c.priceable_type === "menu_item" && c.menu_item_id === key.menuItemId;
    case "menu_component":
      return c.priceable_type === "menu_component" && c.menu_component_id === key.menuComponentId;
    case "protein":
      return (
        c.priceable_type === "protein" &&
        (c.protein_name ?? "").toLowerCase() === key.name.toLowerCase()
      );
    case "swallow":
      return (
        c.priceable_type === "swallow" &&
        (c.swallow_name ?? "").toLowerCase() === key.name.toLowerCase()
      );
  }
}

/**
 * Resolve the retail price for one priceable item against the hierarchy.
 * @param candidates all active retail_prices rows relevant to the order.
 * @param key         the item to price.
 * @param menuVersionId the order's resolved menu version (for override matching).
 */
export function resolveRetailPrice(
  candidates: RetailPriceCandidate[],
  key: PriceableKey,
  menuVersionId: string | null,
): PriceResolution {
  const usable = candidates.filter(
    (c) => c.list_status === "active" && c.is_available_for_direct && matchesKey(c, key),
  );

  // 1. Menu-version-specific override.
  if (menuVersionId) {
    const override = usable.find((c) => c.list_applicable_menu_version_id === menuVersionId);
    if (override) {
      return { ok: true, unitPrice: round2(override.unit_price), retailPriceId: override.id, via: "override" };
    }
  }

  // 2. Active default list.
  const dflt = usable.find((c) => c.list_is_default);
  if (dflt) {
    return { ok: true, unitPrice: round2(dflt.unit_price), retailPriceId: dflt.id, via: "default" };
  }

  // 3. Unavailable.
  return { ok: false, reason: "unavailable" };
}

// ─── Line / item / order math ─────────────────────────────────────────────────

/** unit_price × quantity, rounded to 2 dp. */
export function computeLineTotal(unitPrice: number, quantity: number): number {
  return round2(unitPrice * quantity);
}

/**
 * Combo item unit price = fixed combo price + any separately-priced extras.
 * The fixed price already covers the included components.
 */
export function computeComboItemUnitPrice(
  fixedPrice: number,
  extraLineTotals: number[],
): number {
  return round2(extraLineTotals.reduce((s, n) => s + n, fixedPrice));
}

/** Custom-meal / standalone item unit price = sum of its priced component line totals. */
export function computeComponentSumUnitPrice(componentLineTotals: number[]): number {
  return round2(componentLineTotals.reduce((s, n) => s + n, 0));
}

/** Order subtotal = sum of item line totals (unit_price × item quantity). */
export function computeSubtotal(itemLineTotals: number[]): number {
  return round2(itemLineTotals.reduce((s, n) => s + n, 0));
}

export type OrderTotalsInput = {
  subtotal: number;
  discountTotal?: number;
  deliveryCharge?: number;
  /** Tax rate as a percentage. Defaults to 0 — tax is never imposed automatically. */
  taxRatePercent?: number;
  amountPaid?: number;
};

export type OrderTotals = {
  subtotal: number;
  discountTotal: number;
  deliveryCharge: number;
  taxableAmount: number;
  taxRateSnapshot: number;
  taxTotal: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
};

/**
 * Compute the immutable order totals.
 *   taxable_amount = subtotal - discount_total + delivery_charge
 *   tax_total      = round(taxable_amount * tax_rate / 100, 2)
 *   grand_total    = taxable_amount + tax_total
 *   balance_due    = grand_total - amount_paid
 */
export function computeOrderTotals(input: OrderTotalsInput): OrderTotals {
  const subtotal = round2(input.subtotal);
  const discountTotal = round2(input.discountTotal ?? 0);
  const deliveryCharge = round2(input.deliveryCharge ?? 0);
  const taxRateSnapshot = input.taxRatePercent ?? 0;
  const amountPaid = round2(input.amountPaid ?? 0);

  const taxableAmount = round2(subtotal - discountTotal + deliveryCharge);
  const taxTotal = round2((taxableAmount * taxRateSnapshot) / 100);
  const grandTotal = round2(taxableAmount + taxTotal);
  const balanceDue = round2(grandTotal - amountPaid);

  return {
    subtotal,
    discountTotal,
    deliveryCharge,
    taxableAmount,
    taxRateSnapshot,
    taxTotal,
    grandTotal,
    amountPaid,
    balanceDue,
  };
}
