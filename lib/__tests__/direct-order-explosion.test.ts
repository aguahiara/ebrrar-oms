import { describe, expect, it } from "vitest";
import {
  planExplosion,
  summarisePlan,
  validateExplosionPlan,
  type ExplosionInput,
  type ExplosionInputComponent,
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

describe("combo explosion — Jollof + Dodo + Chicken × 3", () => {
  const input: ExplosionInput = {
    directOrderId: "o1",
    items: [
      {
        id: "it1",
        item_type: "combo",
        quantity: 3,
        components: [
          comp({ id: "main1", component_type: "main", name_snapshot: "Jollof Rice", menu_item_id: "mi-jollof" }),
          comp({ id: "side1", component_type: "side", name_snapshot: "Dodo", operational_treatment: "kitchen_line", menu_component_id: "mc-dodo" }),
          comp({ id: "prot1", component_type: "protein", name_snapshot: "Chicken", operational_treatment: "protein_line", cut: "Cut 8" }),
        ],
      },
    ],
  };

  it("produces one grouped order line at the combo quantity", () => {
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    const line = plan.orderLines[0];
    expect(line).toMatchObject({
      mealNameRaw: "Jollof Rice",
      menuItemId: "mi-jollof",
      sideName: "Dodo",
      quantity: 3,
    });
    expect(line.proteinLines).toHaveLength(1);
    expect(line.proteinLines[0]).toMatchObject({ proteinType: "Chicken", quantityPerMeal: 1, cut: "Cut 8" });
  });

  it("counts Jollof ×3, Dodo ×3, Chicken ×3", () => {
    const s = summarisePlan(planExplosion(input));
    expect(s.mealCounts).toEqual({ "Jollof Rice": 3, Dodo: 3 });
    expect(s.proteinCounts).toEqual({ Chicken: 3 });
  });

  it("assigns every component exactly once (no double count)", () => {
    const plan = planExplosion(input);
    expect(validateExplosionPlan(input, plan)).toEqual({ ok: true, duplicates: [], missing: [] });
  });

  it("is idempotent — re-running yields an identical plan", () => {
    expect(planExplosion(input)).toEqual(planExplosion(input));
  });
});

describe("multiple proteins are multiplied by the line quantity", () => {
  const input: ExplosionInput = {
    directOrderId: "o2",
    items: [
      {
        id: "it2",
        item_type: "custom_meal",
        quantity: 2,
        components: [
          comp({ id: "m2", component_type: "main", name_snapshot: "Fried Rice", menu_item_id: "mi-fr" }),
          comp({ id: "p2a", component_type: "protein", name_snapshot: "Chicken", operational_treatment: "protein_line", quantity: 2 }),
          comp({ id: "p2b", component_type: "protein", name_snapshot: "Beef", operational_treatment: "protein_line", quantity: 1 }),
        ],
      },
    ],
  };

  it("multiplies per-meal protein quantity by the line quantity", () => {
    const s = summarisePlan(planExplosion(input));
    // Chicken 2/meal × 2 meals = 4; Beef 1/meal × 2 = 2.
    expect(s.proteinCounts).toEqual({ Chicken: 4, Beef: 2 });
  });
});

describe("multiple sides do not disappear", () => {
  const input: ExplosionInput = {
    directOrderId: "o3",
    items: [
      {
        id: "it3",
        item_type: "custom_meal",
        quantity: 1,
        components: [
          comp({ id: "m3", component_type: "main", name_snapshot: "White Rice", menu_item_id: "mi-wr" }),
          comp({ id: "s3a", component_type: "side", name_snapshot: "Dodo", menu_component_id: "mc-dodo" }),
          comp({ id: "s3b", component_type: "side", name_snapshot: "Moi Moi", menu_component_id: "mc-moi" }),
          comp({ id: "s3c", component_type: "side", name_snapshot: "Salad", menu_component_id: "mc-salad" }),
        ],
      },
    ],
  };

  it("holds one side on the primary line and gives the rest their own lines", () => {
    const plan = planExplosion(input);
    // Primary (White Rice + Dodo held) + Moi Moi line + Salad line = 3 lines.
    expect(plan.orderLines).toHaveLength(3);
    const s = summarisePlan(plan);
    expect(s.mealCounts).toEqual({ "White Rice": 1, Dodo: 1, "Moi Moi": 1, Salad: 1 });
    expect(validateExplosionPlan(input, plan).ok).toBe(true);
  });
});

describe("drinks and non-kitchen extras stay in the add-on summary", () => {
  const input: ExplosionInput = {
    directOrderId: "o4",
    items: [
      {
        id: "it4",
        item_type: "combo",
        quantity: 2,
        components: [
          comp({ id: "m4", component_type: "main", name_snapshot: "Jollof Rice", menu_item_id: "mi-j" }),
          comp({ id: "d4", component_type: "drink", name_snapshot: "Water", operational_treatment: "addon_summary", menu_component_id: "mc-water" }),
          comp({ id: "x4", component_type: "extra", name_snapshot: "Extra Sauce", operational_treatment: "addon_summary", quantity: 2, menu_component_id: "mc-sauce" }),
        ],
      },
    ],
  };

  it("keeps drinks/extras out of order lines and in the add-on summary", () => {
    const plan = planExplosion(input);
    expect(plan.orderLines).toHaveLength(1);
    expect(plan.orderLines[0].mealNameRaw).toBe("Jollof Rice");
    // No order line represents the drink or extra.
    for (const line of plan.orderLines) {
      expect(line.mealNameRaw).not.toBe("Water");
      expect(line.mealNameRaw).not.toBe("Extra Sauce");
    }
    const s = summarisePlan(plan);
    expect(s.addonCounts).toEqual({ Water: 2, "Extra Sauce": 4 });
    expect(validateExplosionPlan(input, plan).ok).toBe(true);
  });
});

describe("a whole order across mixed items counts every component once", () => {
  it("has no duplicates or missing components", () => {
    const input: ExplosionInput = {
      directOrderId: "o5",
      items: [
        {
          id: "a",
          item_type: "combo",
          quantity: 3,
          components: [
            comp({ id: "a1", component_type: "main", name_snapshot: "Jollof Rice" }),
            comp({ id: "a2", component_type: "side", name_snapshot: "Dodo" }),
            comp({ id: "a3", component_type: "protein", name_snapshot: "Chicken", operational_treatment: "protein_line" }),
          ],
        },
        {
          id: "b",
          item_type: "standalone_item",
          quantity: 1,
          components: [comp({ id: "b1", component_type: "drink", name_snapshot: "Water", operational_treatment: "addon_summary" })],
        },
      ],
    };
    const plan = planExplosion(input);
    expect(validateExplosionPlan(input, plan)).toEqual({ ok: true, duplicates: [], missing: [] });
  });
});
