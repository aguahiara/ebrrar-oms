import { describe, expect, it } from "vitest";
import {
  computeKitchenSummary,
  type CalcCustomer,
  type CalcOrderLine,
} from "../kitchen-calculation";
import type {
  MealCategory,
  MealCategoryMapping,
  PortionProteinRule,
} from "../kitchen-types";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const DAY = "2026-07-06";

let idSeq = 0;

function mapping(
  meal_name: string,
  meal_category: string,
  unit: MealCategoryMapping["unit"],
  status: "Active" | "Inactive" = "Active",
): MealCategoryMapping {
  return {
    id: `m${++idSeq}`,
    meal_name,
    meal_category,
    meal_category_id: `cat-${meal_category.toLowerCase().replace(/\s+/g, "-")}`,
    unit,
    status,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
  };
}

function category(
  name: string,
  default_unit: MealCategory["default_unit"],
  status: "Active" | "Inactive" = "Active",
): MealCategory {
  return {
    id: `cat-${name.toLowerCase().replace(/\s+/g, "-")}`,
    name,
    default_unit,
    status,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
  };
}

const MAPPINGS: MealCategoryMapping[] = [
  mapping("Jollof Rice", "Rice Meal", "Scoops"),
  mapping("Fried Rice", "Rice Meal", "Scoops"),
  mapping("White Rice", "Rice Meal", "Scoops"),
  mapping("Eba", "Swallow", "Grams"),
  mapping("Fried Plantain", "Side", "Slices"),
  mapping("Potatoes", "Side", "Pieces"),
  mapping("Egusi Soup", "Soup", "Scoops"),
  mapping("Vegetable Soup", "Soup", "Scoops"),
  mapping("Beans Porridge", "Other Meal", "Grams"),
];

const CATEGORIES: MealCategory[] = [
  category("Rice Meal", "Scoops"),
  category("Swallow", "Grams"),
  category("Soup", "Scoops"),
  category("Other Meal", "Grams"),
  category("Side", "Pieces"),
];

function proteinRule(overrides: Partial<PortionProteinRule>): PortionProteinRule {
  return {
    id: `r${++idSeq}`,
    portion_profile_id: "p1",
    protein_type: "Beef",
    default_quantity: 1,
    unit: "Pieces",
    default_cut: null,
    default_size: null,
    default_subtype: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

function orderLine(overrides: Partial<CalcOrderLine>): CalcOrderLine {
  return {
    id: `l${++idSeq}`,
    meal_name: "Jollof Rice",
    meal_name_raw: "Jollof Rice",
    swallow_name: null,
    side_name: null,
    protein_text: null,
    quantity: 1,
    employee_ref: null,
    protein_lines: [],
    ...overrides,
  };
}

/** Customer A: rice = 2 scoops, swallow = 350 g, soup = 2 scoops; beef ×2, chicken ×1 Cut 4. */
function customerA(lines: CalcOrderLine[]): CalcCustomer {
  return {
    customer_id: "cust-a",
    customer_name: "Customer A",
    has_active_profile: true,
    meal_portions: [
      { meal_category: "Rice Meal", quantity: 2, unit: "Scoops" },
      { meal_category: "Swallow", quantity: 350, unit: "Grams" },
      { meal_category: "Soup", quantity: 2, unit: "Scoops" },
      { meal_category: "Other Meal", quantity: 400, unit: "Grams" },
      { meal_category: "Side", quantity: 5, unit: "Slices" },
    ],
    protein_rules: [
      proteinRule({ protein_type: "Beef", default_quantity: 2 }),
      proteinRule({ protein_type: "Chicken", default_quantity: 1, default_cut: "Cut 4" }),
    ],
    lines,
  };
}

function run(
  customers: CalcCustomer[],
  overrides?: { mappings?: MealCategoryMapping[]; categories?: MealCategory[] },
) {
  return computeKitchenSummary({
    service_day: DAY,
    customers,
    mappings: overrides?.mappings ?? MAPPINGS,
    categories: overrides?.categories ?? CATEGORIES,
    protein_vocab: [],
  });
}

// ─── Scenario 1: 10 × Jollof Rice with Beef ───────────────────────────────────

describe("Scenario 1: rice portion 2 scoops, beef 2 pieces", () => {
  it("10 orders → 20 scoops Jollof, 20 pieces Beef", () => {
    const lines = Array.from({ length: 10 }, () =>
      orderLine({ protein_text: "Beef" }),
    );
    const report = run([customerA(lines)]);
    const [customer] = report.customers;

    expect(customer.meal_lines).toContainEqual(
      expect.objectContaining({
        meal_name: "Jollof Rice",
        meal_category: "Rice Meal",
        order_count: 10,
        portion_per_order: 2,
        total_required: 20,
        unit: "Scoops",
      }),
    );
    expect(customer.protein_lines).toContainEqual(
      expect.objectContaining({
        protein_type: "Beef",
        order_count: 10,
        total_required: 20,
        unit: "Pieces",
      }),
    );
  });
});

// ─── Scenario 2: 8 × Fried Rice with Chicken (default Cut 4) ─────────────────

describe("Scenario 2: chicken default 1 piece Cut 4", () => {
  it("8 orders → 16 scoops, 8 × Cut 4, 2 whole chickens", () => {
    const lines = Array.from({ length: 8 }, () =>
      orderLine({ meal_name: "Fried Rice", protein_text: "Chicken" }),
    );
    const report = run([customerA(lines)]);
    const [customer] = report.customers;

    expect(customer.meal_lines).toContainEqual(
      expect.objectContaining({ meal_name: "Fried Rice", total_required: 16 }),
    );
    const chicken = customer.protein_lines.find((p) => p.protein_type === "Chicken");
    expect(chicken).toMatchObject({
      variant: "Cut 4",
      order_count: 8,
      total_required: 8,
      kitchen_equivalent: "2 whole chickens",
    });
  });
});

// ─── Scenario 3: explicit 2 × Cut 8 = 0.25 whole chicken ─────────────────────

describe("Scenario 3: explicit cut overrides default", () => {
  it("one order of 2 pieces Cut 8 → 0.25 whole chicken", () => {
    const report = run([
      customerA([orderLine({ protein_text: "2 pieces Cut 8 Chicken" })]),
    ]);
    const chicken = report.customers[0].protein_lines.find(
      (p) => p.protein_type === "Chicken",
    );
    expect(chicken).toMatchObject({
      variant: "Cut 8",
      total_required: 2,
      kitchen_equivalent: "0.25 whole chickens",
    });
  });
});

// ─── Scenarios 4 & 5: turkey/fish defaults recorded ──────────────────────────

describe("Scenarios 4 & 5: global defaults recorded in the report", () => {
  it("turkey without size → Large + Assumption row", () => {
    const report = run([customerA([orderLine({ protein_text: "Turkey" })])]);
    expect(report.customers[0].protein_lines).toContainEqual(
      expect.objectContaining({ protein_type: "Turkey", variant: "Large" }),
    );
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: "Turkey size not stated",
        severity: "Assumption",
        customer_id: "cust-a",
        service_day: DAY,
      }),
    );
  });

  it("fish without type → Hake + Assumption row", () => {
    const report = run([customerA([orderLine({ protein_text: "Fish" })])]);
    expect(report.customers[0].protein_lines).toContainEqual(
      expect.objectContaining({ protein_type: "Fish", variant: "Hake" }),
    );
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: "Fish type not stated",
        severity: "Assumption",
      }),
    );
  });
});

// ─── Scenario 6: manual batch of 10 counts as 10 ─────────────────────────────

describe("Scenario 6: batch quantity expands to individual portions", () => {
  it("one line with quantity 10 → 20 scoops and 20 beef pieces", () => {
    const report = run([
      customerA([orderLine({ quantity: 10, protein_text: "Beef" })]),
    ]);
    const [customer] = report.customers;
    expect(customer.meal_lines[0]).toMatchObject({
      order_count: 10,
      total_required: 20,
    });
    expect(customer.protein_lines[0]).toMatchObject({
      order_count: 10,
      total_required: 20,
    });
  });
});

// ─── Scenario 7: multi-protein orders ────────────────────────────────────────

describe("Scenario 7: Chicken and Beef calculated separately", () => {
  it("50 orders → Chicken Cut 4 = 50 pcs (12.5 whole), Beef = 100 pcs", () => {
    const lines = Array.from({ length: 50 }, () =>
      orderLine({ protein_text: "Chicken and Beef" }),
    );
    const report = run([customerA(lines)]);
    const proteins = report.customers[0].protein_lines;

    expect(proteins).toContainEqual(
      expect.objectContaining({
        protein_type: "Chicken",
        variant: "Cut 4",
        total_required: 50,
        kitchen_equivalent: "12.5 whole chickens",
      }),
    );
    expect(proteins).toContainEqual(
      expect.objectContaining({ protein_type: "Beef", total_required: 100 }),
    );
    // Spec worked example: Jollof = 100 scoops.
    expect(report.customers[0].meal_lines[0].total_required).toBe(100);
  });
});

// ─── Scenario 8: unmapped meal flagged ───────────────────────────────────────

describe("Scenario 8: meal without category mapping", () => {
  it("is excluded from totals and flagged as Error", () => {
    const report = run([
      customerA([orderLine({ meal_name: "Mystery Stew", meal_name_raw: "Mystery Stew" })]),
    ]);
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'No meal category mapping for "Mystery Stew"',
        severity: "Error",
        meal_name: "Mystery Stew",
      }),
    );
    expect(report.summary.error_count).toBe(1);
  });

  it("inactive mappings do not count", () => {
    const report = run([customerA([orderLine({})])], {
      mappings: [mapping("Jollof Rice", "Rice Meal", "Scoops", "Inactive")],
    });
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.summary.error_count).toBe(1);
  });
});

// ─── Scenario 9: missing portion profile ─────────────────────────────────────

describe("Scenario 9: customer without a portion profile", () => {
  it("produces no meal totals and a clear Error flag", () => {
    const noProfile: CalcCustomer = {
      customer_id: "cust-b",
      customer_name: "Customer B",
      has_active_profile: false,
      meal_portions: [],
      protein_rules: [],
      lines: [orderLine({})],
    };
    const report = run([noProfile]);
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: "No active portion profile for Customer B",
        severity: "Error",
      }),
    );
  });

  it("missing category portion within a profile is also flagged", () => {
    const partial = customerA([orderLine({ meal_name: "Eba", meal_name_raw: "Eba" })]);
    partial.meal_portions = [{ meal_category: "Rice Meal", quantity: 2, unit: "Scoops" }];
    const report = run([partial]);
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({ severity: "Error" }),
    );
  });
});

// ─── Swallow / side expansion and kg conversion ──────────────────────────────

describe("swallow and side items", () => {
  it("Eba swallow converts grams to kg (25 × 350 g = 8.75 kg)", () => {
    const lines = Array.from({ length: 25 }, () =>
      orderLine({
        meal_name: "Jollof Rice",
        swallow_name: "Eba",
      }),
    );
    const report = run([customerA(lines)]);
    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({
        meal_name: "Eba",
        meal_category: "Swallow",
        order_count: 25,
        portion_per_order: 350,
        total_required: 8750,
        unit: "Grams",
        total_kg: 8.75,
      }),
    );
  });

  it("side items get their own summary row (60 × 5 slices = 300)", () => {
    const lines = Array.from({ length: 60 }, () =>
      orderLine({ side_name: "Fried Plantain" }),
    );
    const report = run([customerA(lines)]);
    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({
        meal_name: "Fried Plantain",
        meal_category: "Side",
        total_required: 300,
        unit: "Slices",
      }),
    );
  });
});

// ─── Configurable Meal Category Master (rev. 030) ─────────────────────────────

describe("configurable meal categories", () => {
  it("Test 5: 10 orders of Egusi Soup → 20 scoops (Soup category)", () => {
    const lines = Array.from({ length: 10 }, () =>
      orderLine({ meal_name: "Egusi Soup", meal_name_raw: "Egusi Soup" }),
    );
    const report = run([customerA(lines)]);
    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({
        meal_name: "Egusi Soup",
        meal_category: "Soup",
        order_count: 10,
        portion_per_order: 2,
        total_required: 20,
        unit: "Scoops",
      }),
    );
  });

  it("Tests 6 & 10: a brand-new admin-created category calculates and reports", () => {
    const grill = category("Grill", "Pieces");
    const customer = customerA([
      orderLine({ meal_name: "Suya Skewer", meal_name_raw: "Suya Skewer" }),
    ]);
    customer.meal_portions.push({ meal_category: "Grill", quantity: 3, unit: "Pieces" });

    const report = run([customer], {
      mappings: [...MAPPINGS, mapping("Suya Skewer", "Grill", "Pieces")],
      categories: [...CATEGORIES, grill],
    });

    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({
        meal_name: "Suya Skewer",
        meal_category: "Grill",
        total_required: 3,
        unit: "Pieces",
      }),
    );
    expect(report.summary.error_count).toBe(0);
  });

  it("an Inactive category is flagged as Error and excluded from totals", () => {
    const report = run(
      [customerA([orderLine({ meal_name: "Egusi Soup", meal_name_raw: "Egusi Soup" })])],
      {
        categories: [
          ...CATEGORIES.filter((c) => c.name !== "Soup"),
          category("Soup", "Scoops", "Inactive"),
        ],
      },
    );
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'Meal category "Soup" is inactive',
        severity: "Error",
      }),
    );
  });

  it("a category missing from the master is included with a Warning", () => {
    const report = run(
      [customerA([orderLine({})])],
      { categories: CATEGORIES.filter((c) => c.name !== "Rice Meal") },
    );
    // Still calculated (legacy tolerance)…
    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({ meal_name: "Jollof Rice", total_required: 2 }),
    );
    // …but surfaced for reconciliation.
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'Meal category "Rice Meal" is not in the Meal Category Master',
        severity: "Warning",
      }),
    );
  });

  it("unit mismatch between mapping and portion rule → Warning, portion unit wins", () => {
    const customer = customerA([orderLine({})]);
    customer.meal_portions = [
      { meal_category: "Rice Meal", quantity: 300, unit: "Grams" },
    ];
    const report = run([customer]);

    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: expect.stringContaining("Unit mismatch"),
        severity: "Warning",
      }),
    );
    // Portion rule's unit drives totals (300 g → 0.3 kg).
    expect(report.customers[0].meal_lines).toContainEqual(
      expect.objectContaining({ unit: "Grams", total_required: 300, total_kg: 0.3 }),
    );
  });

  it("Test 9 regression: original categories keep working with the master present", () => {
    const lines = [
      orderLine({}),
      orderLine({ meal_name: "Eba", meal_name_raw: "Eba" }),
      orderLine({ side_name: "Fried Plantain" }),
    ];
    const report = run([customerA(lines)]);
    const names = report.customers[0].meal_lines.map((l) => l.meal_name);
    expect(names).toEqual(
      expect.arrayContaining(["Jollof Rice", "Eba", "Fried Plantain"]),
    );
    expect(report.summary.error_count).toBe(0);
  });
});

// ─── Robust meal-name matching (defect fix: empty Meal / Side Summary) ───────

describe("robust meal name matching", () => {
  it("every category produces a meal row", () => {
    const lines = [
      orderLine({}),
      orderLine({ meal_name: "Eba", meal_name_raw: "Eba" }),
      orderLine({ meal_name: "Egusi Soup", meal_name_raw: "Egusi Soup" }),
      orderLine({ meal_name: "Beans Porridge", meal_name_raw: "Beans Porridge" }),
      orderLine({ side_name: "Fried Plantain" }),
      orderLine({ meal_name: "Potatoes", meal_name_raw: "Potatoes" }),
    ];
    const report = run([customerA(lines)]);
    const byName = new Map(
      report.customers[0].meal_lines.map((l) => [l.meal_name, l]),
    );
    expect(byName.get("Jollof Rice")).toMatchObject({ meal_category: "Rice Meal" });
    expect(byName.get("Eba")).toMatchObject({ meal_category: "Swallow" });
    expect(byName.get("Egusi Soup")).toMatchObject({ meal_category: "Soup" });
    expect(byName.get("Beans Porridge")).toMatchObject({ meal_category: "Other Meal" });
    expect(byName.get("Fried Plantain")).toMatchObject({ meal_category: "Side" });
    expect(byName.get("Potatoes")).toMatchObject({ meal_category: "Side" });
    expect(report.summary.error_count).toBe(0);
  });

  it('"Eba and Egusi Soup" calculates both components', () => {
    const report = run([
      customerA([
        orderLine({ meal_name: "Eba and Egusi Soup", meal_name_raw: "Eba and Egusi Soup" }),
      ]),
    ]);
    const names = report.customers[0].meal_lines.map((l) => l.meal_name);
    expect(names).toEqual(expect.arrayContaining(["Eba", "Egusi Soup"]));
    expect(report.summary.error_count).toBe(0);
  });

  it('"Jollof Rice and Plantain" resolves the Plantain shorthand', () => {
    const report = run([
      customerA([
        orderLine({
          meal_name: "Jollof Rice and Plantain",
          meal_name_raw: "Jollof Rice and Plantain",
        }),
      ]),
    ]);
    const names = report.customers[0].meal_lines.map((l) => l.meal_name);
    expect(names).toEqual(expect.arrayContaining(["Jollof Rice", "Fried Plantain"]));
  });

  it("real menu descriptions match by token subset (AVON regression)", () => {
    const lines = [
      orderLine({
        meal_name: "Ebrrar Jollof Rice Served with Dodo and chciken",
        meal_name_raw: "Ebrrar Jollof Rice Served with Dodo and chciken",
        protein_text: "Chicken",
      }),
      orderLine({
        meal_name: "Vegetable Okro Soup Served with Swallow",
        meal_name_raw: "Vegetable Okro Soup Served with Swallow",
        swallow_name: "Eba",
      }),
      orderLine({
        meal_name: "White Rice & Stew",
        meal_name_raw: "White Rice & Stew",
      }),
    ];
    const report = run([customerA(lines)]);
    const byName = new Map(
      report.customers[0].meal_lines.map((l) => [l.meal_name, l]),
    );
    // Main meals resolve despite the verbose descriptions.
    expect(byName.get("Jollof Rice")).toMatchObject({ order_count: 1 });
    expect(byName.get("Vegetable Soup")).toMatchObject({ meal_category: "Soup" });
    expect(byName.get("White Rice")).toMatchObject({ meal_category: "Rice Meal" });
    // The explicit swallow field still counts.
    expect(byName.get("Eba")).toMatchObject({ meal_category: "Swallow" });
    // Unmapped description add-ons ("Dodo", "chciken" typo) are Warnings that
    // name the exact failing text — NOT Errors, and nothing blocks the meal.
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'No meal category mapping for add-on "Dodo"',
        severity: "Warning",
      }),
    );
    expect(report.summary.error_count).toBe(0);
  });

  it("swallow_name matching a description component is not double-counted", () => {
    const report = run([
      customerA([
        orderLine({
          meal_name: "Eba and Egusi Soup",
          meal_name_raw: "Eba and Egusi Soup",
          swallow_name: "Eba",
        }),
      ]),
    ]);
    const eba = report.customers[0].meal_lines.find((l) => l.meal_name === "Eba");
    expect(eba?.order_count).toBe(1);
  });

  it("ambiguous shorthands are flagged, not guessed", () => {
    // "Rice" could be Jollof, Fried, or White Rice — must stay unmapped.
    const report = run([
      customerA([orderLine({ meal_name: "Rice", meal_name_raw: "Rice" })]),
    ]);
    expect(report.customers[0].meal_lines).toHaveLength(0);
    expect(report.assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'No meal category mapping for "Rice"',
        severity: "Error",
      }),
    );
  });
});

// ─── Explicit protein rows take precedence over parsing ─────────────────────

describe("explicit order_protein_lines rows", () => {
  it("are used instead of the flat protein text", () => {
    const report = run([
      customerA([
        orderLine({
          protein_text: "Beef",
          protein_lines: [
            {
              id: "opl1",
              order_line_id: "l1",
              protein_type: "Goatmeat",
              quantity: 3,
              unit: "Pieces",
              cut: null,
              size: null,
              subtype: null,
              is_from_default: false,
              source: "manual",
              created_at: "2026-01-01T00:00:00Z",
            },
          ],
        }),
      ]),
    ]);
    const proteins = report.customers[0].protein_lines;
    expect(proteins).toHaveLength(1);
    expect(proteins[0]).toMatchObject({ protein_type: "Goatmeat", total_required: 3 });
  });
});
