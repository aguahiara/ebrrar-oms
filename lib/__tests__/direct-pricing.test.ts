import { describe, expect, it } from "vitest";
import {
  computeComboItemUnitPrice,
  computeComponentSumUnitPrice,
  computeLineTotal,
  computeOrderTotals,
  computeSubtotal,
  resolveRetailPrice,
  type RetailPriceCandidate,
} from "../pricing";
import { computePaymentStatus } from "../direct-order-types";

// ─── Price hierarchy ──────────────────────────────────────────────────────────

function cand(overrides: Partial<RetailPriceCandidate>): RetailPriceCandidate {
  return {
    id: "rp",
    priceable_type: "menu_item",
    menu_item_id: "mi1",
    menu_component_id: null,
    protein_name: null,
    swallow_name: null,
    unit_price: 1000,
    is_available_for_direct: true,
    list_status: "active",
    list_is_default: false,
    list_applicable_menu_version_id: null,
    ...overrides,
  };
}

describe("resolveRetailPrice hierarchy", () => {
  it("prefers a menu-version-specific override over the default", () => {
    const candidates = [
      cand({ id: "def", unit_price: 3000, list_is_default: true }),
      cand({ id: "ovr", unit_price: 2500, list_applicable_menu_version_id: "mv1" }),
    ];
    const r = resolveRetailPrice(candidates, { kind: "menu_item", menuItemId: "mi1" }, "mv1");
    expect(r).toEqual({ ok: true, unitPrice: 2500, retailPriceId: "ovr", via: "override" });
  });

  it("falls back to the active default list when no override matches", () => {
    const candidates = [cand({ id: "def", unit_price: 3000, list_is_default: true })];
    const r = resolveRetailPrice(candidates, { kind: "menu_item", menuItemId: "mi1" }, "mv1");
    expect(r).toEqual({ ok: true, unitPrice: 3000, retailPriceId: "def", via: "default" });
  });

  it("returns unavailable when nothing is available for direct ordering", () => {
    const candidates = [cand({ id: "def", list_is_default: true, is_available_for_direct: false })];
    const r = resolveRetailPrice(candidates, { kind: "menu_item", menuItemId: "mi1" }, "mv1");
    expect(r).toEqual({ ok: false, reason: "unavailable" });
  });

  it("ignores non-active price lists", () => {
    const candidates = [cand({ id: "def", list_is_default: true, list_status: "superseded" })];
    expect(resolveRetailPrice(candidates, { kind: "menu_item", menuItemId: "mi1" }, null).ok).toBe(false);
  });
});

// ─── Item pricing ─────────────────────────────────────────────────────────────

describe("item pricing", () => {
  it("prices a combo with a separately-priced extra (fixed + extra)", () => {
    const extraLineTotal = computeLineTotal(700, 1); // Plantain extra
    const unit = computeComboItemUnitPrice(8500, [extraLineTotal]);
    expect(unit).toBe(9200);
    expect(computeLineTotal(unit, 2)).toBe(18400); // combo × 2
  });

  it("prices a customised meal as the sum of its components", () => {
    const jollof = computeLineTotal(3000, 1);
    const dodo = computeLineTotal(1000, 1);
    const chicken = computeLineTotal(2500, 2); // 2 pieces
    const water = computeLineTotal(500, 1);
    const unit = computeComponentSumUnitPrice([jollof, dodo, chicken, water]);
    expect(unit).toBe(9500);
  });

  it("multiplies unit price by quantity for the line total", () => {
    expect(computeLineTotal(8500, 3)).toBe(25500);
  });
});

// ─── Order totals ─────────────────────────────────────────────────────────────

describe("computeOrderTotals", () => {
  it("adds a delivery charge with zero tax", () => {
    const subtotal = computeSubtotal([25500]);
    const t = computeOrderTotals({ subtotal, deliveryCharge: 1500 });
    expect(t.taxableAmount).toBe(27000);
    expect(t.taxTotal).toBe(0);
    expect(t.grandTotal).toBe(27000);
  });

  it("applies a discount before tax", () => {
    const t = computeOrderTotals({ subtotal: 10000, discountTotal: 1000 });
    expect(t.taxableAmount).toBe(9000);
    expect(t.grandTotal).toBe(9000);
  });

  it("does not impose tax by default (rate 0)", () => {
    const t = computeOrderTotals({ subtotal: 10000 });
    expect(t.taxRateSnapshot).toBe(0);
    expect(t.taxTotal).toBe(0);
    expect(t.grandTotal).toBe(10000);
  });

  it("applies a non-zero tax rate to the taxable amount", () => {
    const t = computeOrderTotals({ subtotal: 10000, taxRatePercent: 7.5 });
    expect(t.taxTotal).toBe(750);
    expect(t.grandTotal).toBe(10750);
  });

  it("computes the balance due after a partial payment", () => {
    const t = computeOrderTotals({ subtotal: 25500, deliveryCharge: 1500, amountPaid: 10000 });
    expect(t.grandTotal).toBe(27000);
    expect(t.balanceDue).toBe(17000);
    expect(computePaymentStatus({ grandTotal: t.grandTotal, amountPaid: t.amountPaid })).toBe(
      "partially_paid",
    );
  });

  it("marks fully-paid and pending correctly", () => {
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 27000 })).toBe("paid");
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 0 })).toBe("payment_pending");
  });
});
