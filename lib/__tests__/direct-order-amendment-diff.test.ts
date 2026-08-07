import { describe, it, expect } from "vitest";
import {
  planAmendment,
  buildRevisionDiff,
  type CurrentComponent,
  type CurrentItem,
  type RevisionSnapshot,
} from "../direct-order-amendment-diff";

function item(partial: Partial<CurrentItem> & { id: string; name_snapshot: string }): CurrentItem {
  return {
    item_type: "combo",
    direct_combo_id: null,
    description_snapshot: null,
    image_ref_snapshot: null,
    quantity: 1,
    unit_price_snapshot: 4000,
    price_source: "component_sum",
    currency: "NGN",
    sort_order: 0,
    ...partial,
  };
}
function comp(partial: Partial<CurrentComponent> & { direct_order_item_id: string; component_type: string; name_snapshot: string }): CurrentComponent {
  return {
    source_kind: "menu_item",
    menu_item_id: null,
    menu_component_id: null,
    quantity: 1,
    cut: null,
    size: null,
    subtype: null,
    unit_price_snapshot: 0,
    line_total_snapshot: 0,
    retail_price_id: null,
    is_priced: true,
    operational_treatment: "kitchen_line",
    sort_order: 0,
    ...partial,
  };
}

describe("planAmendment (Part B/C, P.2-8)", () => {
  const current = {
    items: [item({ id: "i1", name_snapshot: "Jollof Combo", quantity: 3, unit_price_snapshot: 4000 })],
    components: [
      comp({ direct_order_item_id: "i1", component_type: "main", name_snapshot: "Jollof Rice", quantity: 1, operational_treatment: "kitchen_line" }),
      comp({ direct_order_item_id: "i1", component_type: "protein", name_snapshot: "Chicken", quantity: 2, operational_treatment: "protein_line" }),
    ],
  };

  it("P.3 quantity decrease re-scales the line total", () => {
    const p = planAmendment(current, [{ sourceItemId: "i1", quantity: 2 }]);
    expect(p.items[0].quantity).toBe(2);
    expect(p.items[0].line_total_snapshot).toBe(8000); // 4000 × 2
    expect(p.subtotal).toBe(8000);
    expect(p.productionImpact).toBe(true); // meal qty changed 3→2
  });

  it("P.2 quantity increase re-scales", () => {
    const p = planAmendment(current, [{ sourceItemId: "i1", quantity: 5 }]);
    expect(p.items[0].line_total_snapshot).toBe(20000);
  });

  it("P.4 add via duplicate produces two priced lines", () => {
    const p = planAmendment(current, [
      { sourceItemId: "i1", quantity: 3 },
      { sourceItemId: "i1", quantity: 1 },
    ]);
    expect(p.items).toHaveLength(2);
    expect(p.subtotal).toBe(16000); // 12000 + 4000
  });

  it("P.5 remove leaves the item out and re-prices the rest", () => {
    const two = {
      items: [
        item({ id: "i1", name_snapshot: "A", quantity: 1, unit_price_snapshot: 1000 }),
        item({ id: "i2", name_snapshot: "B", quantity: 1, unit_price_snapshot: 2000 }),
      ],
      components: [comp({ direct_order_item_id: "i1", component_type: "main", name_snapshot: "A" })],
    };
    const p = planAmendment(two, [{ sourceItemId: "i2", quantity: 1 }]);
    expect(p.items).toHaveLength(1);
    expect(p.items[0].name_snapshot).toBe("B");
    expect(p.subtotal).toBe(2000);
  });

  it("clones priced components unchanged (no silent re-pricing) with correct protein multiplication", () => {
    const p = planAmendment(current, [{ sourceItemId: "i1", quantity: 2 }]);
    const protein = p.items[0].components.find((c) => c.component_type === "protein")!;
    expect(protein.quantity).toBe(2); // per-item unchanged; effective 2×2=4 handled at explosion
  });

  it("P.7 protein-only amendment is production-relevant", () => {
    const cur = {
      items: [item({ id: "p1", item_type: "standalone_item", name_snapshot: "Chicken", quantity: 4, unit_price_snapshot: 500 })],
      components: [comp({ direct_order_item_id: "p1", component_type: "protein", name_snapshot: "Chicken", quantity: 1, operational_treatment: "protein_line" })],
    };
    expect(planAmendment(cur, [{ sourceItemId: "p1", quantity: 6 }]).productionImpact).toBe(true);
  });

  it("H.4 drinks-only quantity change is NOT production-relevant", () => {
    const cur = {
      items: [item({ id: "d1", item_type: "standalone_item", name_snapshot: "Coke", quantity: 2, unit_price_snapshot: 500 })],
      components: [comp({ direct_order_item_id: "d1", component_type: "drink", name_snapshot: "Coke", quantity: 1, operational_treatment: "addon_summary" })],
    };
    expect(planAmendment(cur, [{ sourceItemId: "d1", quantity: 4 }]).productionImpact).toBe(false);
  });

  it("rejects unknown source item and non-positive quantity", () => {
    expect(() => planAmendment(current, [{ sourceItemId: "nope", quantity: 1 }])).toThrow();
    expect(() => planAmendment(current, [{ sourceItemId: "i1", quantity: 0 }])).toThrow();
  });
});

describe("buildRevisionDiff (Part L.4, P.43)", () => {
  const rev = (revisionNo: number, items: RevisionSnapshot["items"]): RevisionSnapshot => ({
    revisionNo,
    items,
    subtotal: items.reduce((s, i) => s + i.lineTotal, 0),
  });

  it("detects quantity, price, added and removed items", () => {
    const prev = rev(1, [
      { name: "Jollof Combo", itemType: "combo", quantity: 3, lineTotal: 12000 },
      { name: "Water", itemType: "standalone_item", quantity: 1, lineTotal: 500 },
    ]);
    const curr = rev(2, [
      { name: "Jollof Combo", itemType: "combo", quantity: 2, lineTotal: 8000 },
      { name: "Coke", itemType: "standalone_item", quantity: 1, lineTotal: 700 },
    ]);
    const diff = buildRevisionDiff(prev, curr);
    expect(diff.quantityChanged).toEqual([{ name: "Jollof Combo", from: 3, to: 2 }]);
    expect(diff.priceChanged).toContainEqual({ name: "Jollof Combo", from: 12000, to: 8000 });
    expect(diff.added.map((a) => a.name)).toEqual(["Coke"]);
    expect(diff.removed.map((a) => a.name)).toEqual(["Water"]);
  });

  it("reports no changes for identical revisions", () => {
    const same = rev(1, [{ name: "A", itemType: "combo", quantity: 1, lineTotal: 1000 }]);
    const diff = buildRevisionDiff(same, rev(2, [{ name: "A", itemType: "combo", quantity: 1, lineTotal: 1000 }]));
    expect(diff.added).toHaveLength(0);
    expect(diff.removed).toHaveLength(0);
    expect(diff.quantityChanged).toHaveLength(0);
    expect(diff.priceChanged).toHaveLength(0);
  });
});
