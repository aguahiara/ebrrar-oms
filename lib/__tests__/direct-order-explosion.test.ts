import { describe, expect, it } from "vitest";
import {
  planExplosion,
  STANDALONE_PROTEIN_LABEL,
  summarisePlan,
  validateExplosionPlan,
  type ExplosionInput,
  type ExplosionInputComponent,
  type ExplosionInputItem,
} from "../combos";

let seq = 0;
function comp(overrides: Partial<ExplosionInputComponent>): ExplosionInputComponent {
  return {
    id: `c${seq++}`,
    component_type: "main",
    operational_treatment: "kitchen_line",
    name_snapshot: "Jollof Rice",
    menu_item_id: null,
    menu_component_id: null,
    quantity: 1,
    cut: null,
    size: null,
    subtype: null,
    ...overrides,
  };
}

// Component builders per category (operational_treatment defaults included).
const main = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "main", operational_treatment: "kitchen_line", name_snapshot: name, ...o });
const soup = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "soup", operational_treatment: "kitchen_line", name_snapshot: name, ...o });
const protein = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "protein", operational_treatment: "protein_line", name_snapshot: name, ...o });
const side = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "side", operational_treatment: "kitchen_line", name_snapshot: name, ...o });
const swallow = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "swallow", operational_treatment: "kitchen_line", name_snapshot: name, ...o });
const drink = (name: string, o: Partial<ExplosionInputComponent> = {}) =>
  comp({ component_type: "drink", operational_treatment: "addon_summary", name_snapshot: name, ...o });

function order(items: ExplosionInputItem[]): ExplosionInput {
  return { directOrderId: "o", items };
}
function item(components: ExplosionInputComponent[], quantity = 1, item_type: ExplosionInputItem["item_type"] = "custom_meal"): ExplosionInputItem {
  return { id: `it${seq++}`, item_type, quantity, components };
}

// ─── Original combo behaviour still holds ─────────────────────────────────────

describe("combo — Jollof + Dodo + Chicken × 3", () => {
  const input = order([
    item(
      [
        main("Jollof Rice", { menu_item_id: "mi-jollof" }),
        side("Dodo", { menu_component_id: "mc-dodo" }),
        protein("Chicken", { cut: "Cut 8" }),
      ],
      3,
      "combo",
    ),
  ]);

  it("produces one grouped line, side held, protein on the meal line", () => {
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    expect(plan.orderLines[0]).toMatchObject({ mealNameRaw: "Jollof Rice", sideName: "Dodo", quantity: 3, anchorKind: "meal" });
    expect(plan.orderLines[0].proteinLines[0]).toMatchObject({ proteinType: "Chicken", quantityPerMeal: 1, cut: "Cut 8" });
  });

  it("counts Jollof ×3, Dodo ×3, Chicken ×3", () => {
    const s = summarisePlan(planExplosion(input));
    expect(s.mealCounts).toEqual({ "Jollof Rice": 3, Dodo: 3 });
    expect(s.proteinCounts).toEqual({ Chicken: 3 });
  });
});

// ─── Standalone proteins ──────────────────────────────────────────────────────

describe("standalone proteins", () => {
  it("counts a Chicken-only order correctly with no false meal", () => {
    const input = order([item([protein("Chicken")], 1, "standalone_item")]);
    const plan = planExplosion(input);
    const s = summarisePlan(plan);
    expect(s.proteinCounts).toEqual({ Chicken: 1 });
    expect(s.mealCounts).toEqual({}); // no false main-meal total
    expect(plan.orderLines).toHaveLength(1);
    expect(plan.orderLines[0].anchorKind).toBe("protein_carrier");
    expect(plan.orderLines[0].mealNameRaw).toBeNull();
  });

  it("counts a Beef-only order with quantity > 1", () => {
    const input = order([item([protein("Beef")], 3, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines[0].quantity).toBe(3);
    expect(summarisePlan(plan).proteinCounts).toEqual({ Beef: 3 });
  });

  it("counts multiple standalone proteins independently", () => {
    const input = order([item([protein("Chicken", { quantity: 2 }), protein("Beef", { quantity: 1 })], 1, "custom_meal")]);
    expect(summarisePlan(planExplosion(input)).proteinCounts).toEqual({ Chicken: 2, Beef: 1 });
  });

  it("surfaces standalone proteins in operational (packaging/fulfilment) output", () => {
    const input = order([item([protein("Chicken")], 2, "standalone_item")]);
    const plan = planExplosion(input);
    // A real operational line carries the protein (order_line + order_protein_lines).
    expect(plan.orderLines.some((l) => l.proteinLines.length > 0)).toBe(true);
    expect(plan.componentLinks.some((l) => l.target === "protein_line")).toBe(true);
    expect(summarisePlan(plan).proteinCounts).toEqual({ Chicken: 2 });
  });
});

// ─── Standalone sides ─────────────────────────────────────────────────────────

describe("standalone sides", () => {
  it("retains and counts a Dodo-only order", () => {
    const input = order([item([side("Dodo")], 1, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    expect(plan.orderLines[0]).toMatchObject({ anchorKind: "side", mealNameRaw: "Dodo" });
    expect(summarisePlan(plan).mealCounts).toEqual({ Dodo: 1 });
  });

  it("counts multiple standalone sides", () => {
    const input = order([item([side("Dodo"), side("Salad")], 2, "custom_meal")]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ Dodo: 2, Salad: 2 });
  });

  it("retains both sides on a meal with two different sides", () => {
    const input = order([item([main("White Rice"), side("Dodo"), side("Moi Moi")], 1)]);
    const plan = planExplosion(input);
    expect(summarisePlan(plan).mealCounts).toEqual({ "White Rice": 1, Dodo: 1, "Moi Moi": 1 });
    expect(validateExplosionPlan(input, plan).ok).toBe(true);
  });

  it("does not lose or duplicate a multi-portion additional side", () => {
    const input = order([item([main("Jollof Rice"), side("Dodo", { quantity: 2 })], 2)]);
    const plan = planExplosion(input);
    // Dodo qty 2 is not held (would lose the 2×); it gets its own line: 2 (item) × 2 (portion) = 4.
    expect(summarisePlan(plan).mealCounts).toEqual({ "Jollof Rice": 2, Dodo: 4 });
    expect(validateExplosionPlan(input, plan).ok).toBe(true);
  });
});

// ─── Standalone swallows ──────────────────────────────────────────────────────

describe("standalone swallows", () => {
  it("retains and counts a Pounded Yam-only order", () => {
    const input = order([item([swallow("Pounded Yam")], 1, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines[0]).toMatchObject({ anchorKind: "swallow", mealNameRaw: "Pounded Yam" });
    expect(summarisePlan(plan).mealCounts).toEqual({ "Pounded Yam": 1 });
  });

  it("counts multiple standalone swallows", () => {
    const input = order([item([swallow("Pounded Yam"), swallow("Eba")], 1)]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Pounded Yam": 1, Eba: 1 });
  });

  it("allows soup and swallow quantities to differ", () => {
    const input = order([item([soup("Egusi Soup", { quantity: 1 }), swallow("Pounded Yam", { quantity: 2 })], 1)]);
    // Egusi ×1; Pounded Yam qty 2 → own line, counted 2.
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Egusi Soup": 1, "Pounded Yam": 2 });
  });

  it("does not create a false soup or meal total for a standalone swallow", () => {
    const input = order([item([swallow("Pounded Yam")], 1, "standalone_item")]);
    const s = summarisePlan(planExplosion(input));
    expect(s.mealCounts).toEqual({ "Pounded Yam": 1 });
    expect(s.proteinCounts).toEqual({});
  });
});

// ─── Explosion planning matrix (1–17) ─────────────────────────────────────────

describe("explosion planning matrix", () => {
  it("1. main meal only", () => {
    const input = order([item([main("Jollof Rice")], 2)]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Jollof Rice": 2 });
  });

  it("2. soup only", () => {
    const input = order([item([soup("Egusi Soup")], 1)]);
    const plan = planExplosion(input);
    expect(plan.orderLines[0].anchorKind).toBe("meal");
    expect(summarisePlan(plan).mealCounts).toEqual({ "Egusi Soup": 1 });
  });

  it("3. protein only", () => {
    const input = order([item([protein("Chicken")], 1, "standalone_item")]);
    const s = summarisePlan(planExplosion(input));
    expect(s.proteinCounts).toEqual({ Chicken: 1 });
    expect(s.mealCounts).toEqual({});
  });

  it("4. side only", () => {
    const input = order([item([side("Dodo")], 1, "standalone_item")]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ Dodo: 1 });
  });

  it("5. swallow only", () => {
    const input = order([item([swallow("Pounded Yam")], 1, "standalone_item")]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Pounded Yam": 1 });
  });

  it("6. drink only", () => {
    const input = order([item([drink("Water", { quantity: 4 })], 1, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(0);
    expect(summarisePlan(plan).addonCounts).toEqual({ Water: 4 });
  });

  it("7. protein and side without a main meal (protein on carrier, not the side)", () => {
    const input = order([item([protein("Chicken"), side("Dodo")], 1)]);
    const plan = planExplosion(input);
    const s = summarisePlan(plan);
    expect(s.mealCounts).toEqual({ Dodo: 1 }); // Dodo is a real side, not a false main
    expect(s.proteinCounts).toEqual({ Chicken: 1 });
    const dodoLine = plan.orderLines.find((l) => l.anchorKind === "side");
    const carrier = plan.orderLines.find((l) => l.anchorKind === "protein_carrier");
    expect(dodoLine?.proteinLines).toEqual([]); // protein NOT on the side line
    expect(carrier?.proteinLines.map((p) => p.proteinType)).toEqual(["Chicken"]);
    expect(validateExplosionPlan(input, plan).ok).toBe(true);
  });

  it("8. soup without swallow", () => {
    const input = order([item([soup("Ogbono Soup")], 1)]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Ogbono Soup": 1 });
  });

  it("9. swallow without soup", () => {
    const input = order([item([swallow("Eba")], 1, "standalone_item")]);
    const s = summarisePlan(planExplosion(input));
    expect(s.mealCounts).toEqual({ Eba: 1 });
  });

  it("10. multiple main meals in one customised group", () => {
    const input = order([item([main("Jollof Rice"), main("Fried Rice")], 2)]);
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(2);
    expect(plan.orderLines.every((l) => l.directOrderItemId === input.items[0].id)).toBe(true); // grouping kept
    expect(summarisePlan(plan).mealCounts).toEqual({ "Jollof Rice": 2, "Fried Rice": 2 });
  });

  it("11. multiple proteins", () => {
    const input = order([item([main("Fried Rice"), protein("Chicken", { quantity: 2 }), protein("Beef", { quantity: 1 })], 2)]);
    expect(summarisePlan(planExplosion(input)).proteinCounts).toEqual({ Chicken: 4, Beef: 2 });
  });

  it("12. multiple sides", () => {
    const input = order([item([main("White Rice"), side("Dodo"), side("Salad"), side("Moi Moi")], 1)]);
    const plan = planExplosion(input);
    expect(summarisePlan(plan).mealCounts).toEqual({ "White Rice": 1, Dodo: 1, Salad: 1, "Moi Moi": 1 });
  });

  it("13. multiple swallows", () => {
    const input = order([item([soup("Egusi Soup"), swallow("Pounded Yam"), swallow("Eba")], 1)]);
    expect(summarisePlan(planExplosion(input)).mealCounts).toEqual({ "Egusi Soup": 1, "Pounded Yam": 1, Eba: 1 });
  });

  it("14. mixed kitchen and add-on components", () => {
    const input = order([
      item(
        [
          main("Jollof Rice"),
          comp({ component_type: "extra", operational_treatment: "kitchen_line", name_snapshot: "Peppered Snail" }),
          drink("Water", { quantity: 2 }),
        ],
        1,
      ),
    ]);
    const plan = planExplosion(input);
    const s = summarisePlan(plan);
    expect(s.mealCounts).toEqual({ "Jollof Rice": 1, "Peppered Snail": 1 });
    expect(s.addonCounts).toEqual({ Water: 2 });
  });

  it("15. no component is counted twice", () => {
    const input = order([
      item([main("Jollof Rice"), side("Dodo"), protein("Chicken")], 3, "combo"),
      item([soup("Egusi Soup"), swallow("Pounded Yam", { quantity: 2 }), protein("Assorted Meat")], 1),
      item([drink("Water", { quantity: 4 })], 1, "standalone_item"),
    ]);
    expect(validateExplosionPlan(input, planExplosion(input))).toEqual({ ok: true, duplicates: [], missing: [] });
  });

  it("16. no false meal anchor for a protein-only order", () => {
    const input = order([item([protein("Chicken", { quantity: 2 })], 1, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines.every((l) => l.anchorKind === "protein_carrier")).toBe(true);
    expect(summarisePlan(plan).mealCounts).toEqual({});
  });

  it("17. re-running the planner produces the same plan without duplicate links", () => {
    const input = order([
      item([main("Jollof Rice"), side("Dodo"), protein("Chicken")], 3, "combo"),
      item([protein("Beef")], 2, "standalone_item"),
    ]);
    const a = planExplosion(input);
    const b = planExplosion(input);
    expect(a).toEqual(b);
    expect(validateExplosionPlan(input, a)).toEqual({ ok: true, duplicates: [], missing: [] });
  });
});

// ─── Protein parent rules: never a side/swallow parent ────────────────────────

describe("protein parent rules", () => {
  it("protein-only creates a carrier with the Standalone Protein note and a protein_carrier link", () => {
    const input = order([item([protein("Chicken", { quantity: 2 })], 1, "standalone_item")]);
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    const carrier = plan.orderLines[0];
    expect(carrier).toMatchObject({ anchorKind: "protein_carrier", mealNameRaw: null, lineNote: STANDALONE_PROTEIN_LABEL });
    expect(plan.componentLinks.filter((l) => l.linkRole === "protein_carrier")).toHaveLength(1);
    const s = summarisePlan(plan);
    expect(s.proteinCounts).toEqual({ Chicken: 2 });
    expect(s.mealCounts).toEqual({}); // no false meal count
  });

  it("protein + side creates separate carrier and side lines; protein not on the side", () => {
    const input = order([item([protein("Chicken", { quantity: 2 }), side("Dodo")], 1)]);
    const plan = planExplosion(input);
    const carrier = plan.orderLines.find((l) => l.anchorKind === "protein_carrier");
    const sideLine = plan.orderLines.find((l) => l.anchorKind === "side");
    expect(carrier).toBeDefined();
    expect(sideLine).toBeDefined();
    expect(sideLine?.proteinLines).toEqual([]);
    expect(carrier?.proteinLines.map((p) => p.proteinType)).toEqual(["Chicken"]);
    expect(summarisePlan(plan)).toEqual({ mealCounts: { Dodo: 1 }, proteinCounts: { Chicken: 2 }, addonCounts: {} });
  });

  it("protein + swallow creates separate carrier and swallow lines; protein not on the swallow", () => {
    const input = order([item([protein("Beef", { quantity: 3 }), swallow("Pounded Yam", { quantity: 2 })], 1)]);
    const plan = planExplosion(input);
    const carrier = plan.orderLines.find((l) => l.anchorKind === "protein_carrier");
    const swallowLine = plan.orderLines.find((l) => l.anchorKind === "swallow");
    expect(carrier).toBeDefined();
    expect(swallowLine?.proteinLines).toEqual([]);
    expect(carrier?.proteinLines.map((p) => p.proteinType)).toEqual(["Beef"]);
    expect(summarisePlan(plan)).toEqual({ mealCounts: { "Pounded Yam": 2 }, proteinCounts: { Beef: 3 }, addonCounts: {} });
  });

  it("never attaches a protein to a side or swallow line even when both are present", () => {
    const input = order([item([protein("Chicken"), side("Dodo"), swallow("Eba")], 1)]);
    const plan = planExplosion(input);
    for (const line of plan.orderLines) {
      if (line.anchorKind === "side" || line.anchorKind === "swallow") {
        expect(line.proteinLines).toEqual([]);
      }
    }
    expect(plan.orderLines.find((l) => l.anchorKind === "protein_carrier")?.proteinLines).toHaveLength(1);
  });

  it("meal + protein attaches to the meal line when the quantity is compatible", () => {
    const input = order([item([main("Jollof Rice"), protein("Chicken", { quantity: 2 })], 1)]);
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    expect(plan.orderLines[0]).toMatchObject({ anchorKind: "meal", mealNameRaw: "Jollof Rice" });
    expect(plan.orderLines[0].proteinLines.map((p) => p.proteinType)).toEqual(["Chicken"]);
    expect(plan.componentLinks.some((l) => l.linkRole === "protein")).toBe(true);
    expect(summarisePlan(plan)).toMatchObject({ mealCounts: { "Jollof Rice": 1 }, proteinCounts: { Chicken: 2 } });
  });

  it("quantity mismatch does not inflate protein totals (2-portion main, Chicken ×3)", () => {
    // Jollof Rice ×2 (per item) + Chicken ×3: the meal line quantity (2) does not
    // match the item quantity (1), so the protein goes to a carrier for an exact
    // count of 3 — never 6.
    const input = order([item([main("Jollof Rice", { quantity: 2 }), protein("Chicken", { quantity: 3 })], 1)]);
    const plan = planExplosion(input);
    const meal = plan.orderLines.find((l) => l.anchorKind === "meal");
    const carrier = plan.orderLines.find((l) => l.anchorKind === "protein_carrier");
    expect(meal?.proteinLines).toEqual([]); // protein NOT distorted onto the 2× meal line
    expect(carrier?.quantity).toBe(1);
    expect(summarisePlan(plan)).toMatchObject({ mealCounts: { "Jollof Rice": 2 }, proteinCounts: { Chicken: 3 } });
  });

  it("protein carrier produces no false meal count and is deterministic / single-counted", () => {
    const input = order([item([protein("Chicken", { quantity: 2 }), protein("Beef", { quantity: 1 }), side("Dodo")], 2)]);
    const a = planExplosion(input);
    const b = planExplosion(input);
    expect(a).toEqual(b); // deterministic
    expect(validateExplosionPlan(input, a)).toEqual({ ok: true, duplicates: [], missing: [] });
    const s = summarisePlan(a);
    expect(s.mealCounts).toEqual({ Dodo: 2 }); // no protein in meal counts
    expect(s.proteinCounts).toEqual({ Chicken: 4, Beef: 2 });
  });
});
