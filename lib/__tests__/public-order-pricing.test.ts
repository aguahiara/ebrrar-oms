import { describe, expect, it } from "vitest";
import {
  buildPublicOrderItems,
  computePublicOrderTotals,
  type CartComponent,
  type CartItem,
  type CatalogueResolvers,
  type PriceKey,
} from "../public-order-pricing";

// ─── In-memory catalogue ──────────────────────────────────────────────────────
const PRICES: Record<string, { unit_price: number; retail_price_id: string }> = {
  "mi:mi-jollof": { unit_price: 3000, retail_price_id: "rp-jollof" },
  "mi:mi-egusi": { unit_price: 3500, retail_price_id: "rp-egusi" },
  "mc:mc-dodo": { unit_price: 1000, retail_price_id: "rp-dodo" },
  "mc:mc-water": { unit_price: 500, retail_price_id: "rp-water" },
  "mc:mc-sauce": { unit_price: 700, retail_price_id: "rp-sauce" },
  "pr:chicken": { unit_price: 2500, retail_price_id: "rp-chicken" },
  "sw:eba": { unit_price: 1200, retail_price_id: "rp-eba" },
};
const NAMES: Record<string, string> = {
  "mi:mi-jollof": "Jollof Rice",
  "mi:mi-egusi": "Egusi Soup",
  "mc:mc-dodo": "Dodo",
  "mc:mc-water": "Water",
  "mc:mc-sauce": "Extra Sauce",
};
const ACTIVE_COMPONENTS = new Set(["mc-dodo", "mc-water", "mc-sauce"]);
const AVAILABLE_ITEMS = new Set(["mi-jollof", "mi-egusi"]);

function keyId(k: PriceKey): string {
  if (k.kind === "menu_item") return `mi:${k.menu_item_id}`;
  if (k.kind === "menu_component") return `mc:${k.menu_component_id}`;
  if (k.kind === "protein") return `pr:${(k.protein_name ?? "").toLowerCase()}`;
  return `sw:${(k.swallow_name ?? "").toLowerCase()}`;
}

const R: CatalogueResolvers = {
  resolvePrice: (k) => PRICES[keyId(k)] ?? null,
  resolveCombo: (id) => {
    if (id === "combo-jollof")
      return {
        name: "Jollof Combo",
        fixed_price: 8500,
        active: true,
        components: [
          { component_type: "main", source_kind: "menu_item", menu_item_id: "mi-jollof", menu_component_id: null, name_snapshot: "Jollof Rice", quantity: 1, cut: null, size: null, subtype: null, operational_treatment: "kitchen_line" },
          { component_type: "protein", source_kind: "protein", menu_item_id: null, menu_component_id: null, name_snapshot: "Chicken", quantity: 1, cut: "Cut 8", size: null, subtype: null, operational_treatment: "protein_line" },
        ],
      };
    if (id === "combo-inactive") return { name: "Old", fixed_price: 5000, active: false, components: [] };
    if (id === "combo-unpriced") return { name: "Free", fixed_price: 0, active: true, components: [] };
    return null;
  },
  isComponentActive: (id) => ACTIVE_COMPONENTS.has(id),
  isMenuItemAvailable: (id) => AVAILABLE_ITEMS.has(id),
  nameFor: (k) => (k.kind === "protein" ? k.protein_name ?? "Protein" : k.kind === "swallow" ? k.swallow_name ?? "Swallow" : NAMES[keyId(k)] ?? "Item"),
};

const standalone = (c: Omit<CartComponent, "quantity"> & { quantity?: number }): CartItem => ({
  item_type: "standalone_item",
  quantity: 1,
  components: [{ quantity: 1, ...c }],
});

describe("unrestricted single-category ordering — each priced independently", () => {
  const cases: Array<[string, CartItem, number]> = [
    ["main only", standalone({ component_type: "main", source_kind: "menu_item", menu_item_id: "mi-jollof" }), 3000],
    ["soup only", standalone({ component_type: "soup", source_kind: "menu_item", menu_item_id: "mi-egusi" }), 3500],
    ["protein only", standalone({ component_type: "protein", source_kind: "protein", protein_name: "Chicken" }), 2500],
    ["side only", standalone({ component_type: "side", source_kind: "menu_component", menu_component_id: "mc-dodo" }), 1000],
    ["swallow only", standalone({ component_type: "swallow", source_kind: "swallow", swallow_name: "Eba" }), 1200],
    ["drink only", standalone({ component_type: "drink", source_kind: "menu_component", menu_component_id: "mc-water" }), 500],
    ["extra only", standalone({ component_type: "extra", source_kind: "menu_component", menu_component_id: "mc-sauce" }), 700],
  ];
  for (const [label, item, expected] of cases) {
    it(label, () => {
      const r = buildPublicOrderItems([item], R);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.subtotal).toBe(expected);
        expect(r.items[0].price_source).toBe("component_sum");
        expect(r.items[0].components).toHaveLength(1);
      }
    });
  }
});

describe("combos", () => {
  it("prices a fixed combo at its fixed price with immutable components", () => {
    const r = buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-jollof", quantity: 1 }], R);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.items[0]).toMatchObject({ price_source: "combo_fixed", unit_price_snapshot: 8500, line_total_snapshot: 8500 });
      expect(r.items[0].components).toHaveLength(2);
      expect(r.items[0].components.every((c) => c.is_priced === false)).toBe(true);
    }
  });

  it("multiplies the fixed price by quantity", () => {
    const r = buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-jollof", quantity: 3 }], R);
    if (r.ok) expect(r.items[0].line_total_snapshot).toBe(25500);
  });

  it("combo plus a separately purchased extra", () => {
    const r = buildPublicOrderItems(
      [{ item_type: "combo", combo_id: "combo-jollof", quantity: 1 }, standalone({ component_type: "extra", source_kind: "menu_component", menu_component_id: "mc-sauce" })],
      R,
    );
    if (r.ok) expect(r.subtotal).toBe(9200);
  });

  it("rejects an inactive or unpriced combo", () => {
    expect(buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-inactive", quantity: 1 }], R).ok).toBe(false);
    expect(buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-unpriced", quantity: 1 }], R).ok).toBe(false);
  });
});

describe("mixed order + server-side pricing", () => {
  it("prices a mixed cart entirely server-side", () => {
    const r = buildPublicOrderItems(
      [
        standalone({ component_type: "main", source_kind: "menu_item", menu_item_id: "mi-jollof" }),
        standalone({ component_type: "protein", source_kind: "protein", protein_name: "Chicken" }),
        standalone({ component_type: "drink", source_kind: "menu_component", menu_component_id: "mc-water" }),
      ],
      R,
    );
    if (r.ok) expect(r.subtotal).toBe(3000 + 2500 + 500);
  });

  it("ignores any price the browser tries to submit (recomputes from catalogue)", () => {
    // A tampered client sends unit_price/line_total on the component; the builder never reads them.
    const tampered = { item_type: "standalone_item", quantity: 1, components: [{ component_type: "protein", source_kind: "protein", protein_name: "Chicken", quantity: 1, unit_price: 1, line_total: 1 }] } as unknown as CartItem;
    const r = buildPublicOrderItems([tampered], R);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.items[0].components[0].unit_price_snapshot).toBe(2500);
  });
});

describe("rejections", () => {
  it("missing price", () => {
    expect(buildPublicOrderItems([standalone({ component_type: "side", source_kind: "menu_component", menu_component_id: "mc-unknown" })], R).ok).toBe(false);
  });
  it("inactive component", () => {
    // priced but not active
    const R2 = { ...R, resolvePrice: () => ({ unit_price: 100, retail_price_id: "x" }) };
    expect(buildPublicOrderItems([standalone({ component_type: "side", source_kind: "menu_component", menu_component_id: "mc-dead" })], R2).ok).toBe(false);
  });
  it("unavailable menu item", () => {
    expect(buildPublicOrderItems([standalone({ component_type: "main", source_kind: "menu_item", menu_item_id: "mi-unavail" })], R).ok).toBe(false);
  });
  it("invalid quantity and quantity-limit", () => {
    expect(buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-jollof", quantity: 0 }], R).ok).toBe(false);
    expect(buildPublicOrderItems([{ item_type: "combo", combo_id: "combo-jollof", quantity: 51 }], R).ok).toBe(false);
  });
  it("empty cart", () => {
    expect(buildPublicOrderItems([], R).ok).toBe(false);
  });
});

describe("order totals (server-side)", () => {
  it("adds delivery fee; discount and tax default to zero", () => {
    const t = computePublicOrderTotals({ subtotal: 8500, deliveryFee: 1500 });
    expect(t).toMatchObject({ subtotal: 8500, discountTotal: 0, deliveryCharge: 1500, taxTotal: 0, grandTotal: 10000, balanceDue: 10000 });
  });
  it("pickup has no delivery fee", () => {
    expect(computePublicOrderTotals({ subtotal: 2500 }).grandTotal).toBe(2500);
  });
});
