// Combo / customised-meal explosion PLANNER for Direct Customer Ordering.
//
// Pure and deterministic — no database writes. Given the immutable component
// snapshot of an approved order, it produces an explosion PLAN: the operational
// order_line rows, the order_protein_lines, the add-on summary, and the
// component→line links. A service layer later persists the plan (once, guarded
// by direct_orders.exploded_at). Re-running the planner yields an identical plan,
// and every component is assigned to exactly one target, so nothing is
// double-counted.
//
// Explosion rules (confirmed):
//   • A primary meal or soup (kitchen_line) anchors a grouped meal order line.
//   • One compatible single-portion side and one single-portion swallow may be
//     HELD on the primary line (order_line.side_name / swallow_name).
//   • Additional meal-bearing items and additional/multi-portion sides create
//     their own order lines.
//   • Proteins (protein_line) become order_protein_lines on the primary line;
//     the kitchen engine multiplies protein quantity by the line quantity.
//   • Drinks and non-kitchen extras (addon_summary) never enter order_line; they
//     are counted in a dedicated add-on summary.

import type {
  ComponentType,
  ItemType,
  OperationalTreatment,
} from "./direct-order-types";

// ─── Planner input ────────────────────────────────────────────────────────────

export type ExplosionInputComponent = {
  id: string;
  component_type: ComponentType;
  operational_treatment: OperationalTreatment;
  name_snapshot: string;
  menu_item_id: string | null;
  menu_component_id: string | null;
  /** Quantity per one item unit. */
  quantity: number;
  cut?: string | null;
  size?: string | null;
  subtype?: string | null;
};

export type ExplosionInputItem = {
  id: string;
  item_type: ItemType;
  /** The item multiplier (e.g. combo × 3). */
  quantity: number;
  components: ExplosionInputComponent[];
};

export type ExplosionInput = {
  directOrderId: string;
  items: ExplosionInputItem[];
};

// ─── Planner output ───────────────────────────────────────────────────────────

export type PlannedProteinLine = {
  componentId: string;
  proteinType: string;
  /** Per-meal quantity; effective pieces = quantityPerMeal × order line quantity. */
  quantityPerMeal: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
};

export type PlannedOrderLine = {
  /** Stable deterministic key within the plan. */
  ref: string;
  directOrderItemId: string;
  menuItemId: string | null;
  mealNameRaw: string;
  sideName: string | null;
  swallowName: string | null;
  /** order_line.quantity for the operational row. */
  quantity: number;
  proteinLines: PlannedProteinLine[];
  /** Components consumed by this line (anchor + held side/swallow + proteins). */
  componentIds: string[];
};

export type PlannedAddon = {
  componentId: string;
  directOrderItemId: string;
  name: string;
  componentType: ComponentType;
  quantityPerItem: number;
  /** quantityPerItem × item.quantity. */
  quantity: number;
};

export type ComponentLink = {
  componentId: string;
  target: "order_line" | "protein_line" | "addon_summary" | "unlinked";
  orderLineRef: string | null;
  linkRole: "anchor" | "side" | "swallow" | "protein" | null;
};

export type ExplosionPlan = {
  directOrderId: string;
  orderLines: PlannedOrderLine[];
  addonSummary: PlannedAddon[];
  componentLinks: ComponentLink[];
  warnings: string[];
};

// ─── Planner ──────────────────────────────────────────────────────────────────

export function planExplosion(input: ExplosionInput): ExplosionPlan {
  const orderLines: PlannedOrderLine[] = [];
  const addonSummary: PlannedAddon[] = [];
  const componentLinks: ComponentLink[] = [];
  const warnings: string[] = [];

  for (const item of input.items) {
    const q = item.quantity;

    // Partition by operational treatment (exhaustive; each component once).
    const proteins = item.components.filter((c) => c.operational_treatment === "protein_line");
    const addons = item.components.filter((c) => c.operational_treatment === "addon_summary");
    const kitchen = item.components.filter((c) => c.operational_treatment === "kitchen_line");

    const anchors = kitchen.filter((c) => c.component_type === "main" || c.component_type === "soup");
    const sides = kitchen.filter((c) => c.component_type === "side");
    const swallows = kitchen.filter((c) => c.component_type === "swallow");
    const otherKitchen = kitchen.filter(
      (c) =>
        c.component_type !== "main" &&
        c.component_type !== "soup" &&
        c.component_type !== "side" &&
        c.component_type !== "swallow",
    );

    const itemLines: PlannedOrderLine[] = [];

    const newLine = (
      c: ExplosionInputComponent,
      role: "anchor",
      lineQuantity: number,
    ): PlannedOrderLine => {
      const line: PlannedOrderLine = {
        ref: `${item.id}#L${orderLines.length + itemLines.length}`,
        directOrderItemId: item.id,
        menuItemId: c.menu_item_id,
        mealNameRaw: c.name_snapshot,
        sideName: null,
        swallowName: null,
        quantity: lineQuantity,
        proteinLines: [],
        componentIds: [c.id],
      };
      itemLines.push(line);
      componentLinks.push({ componentId: c.id, target: "order_line", orderLineRef: line.ref, linkRole: role });
      return line;
    };

    // 1. Anchor lines: main/soup first, then any other kitchen-treated components.
    for (const a of [...anchors, ...otherKitchen]) {
      newLine(a, "anchor", q * a.quantity);
    }

    // 2. Sides: hold one single-portion side on the first line, else own line.
    sides.forEach((s, idx) => {
      const primary = itemLines[0];
      if (idx === 0 && primary && primary.sideName === null && s.quantity === 1) {
        primary.sideName = s.name_snapshot;
        primary.componentIds.push(s.id);
        componentLinks.push({ componentId: s.id, target: "order_line", orderLineRef: primary.ref, linkRole: "side" });
      } else {
        newLine(s, "anchor", q * s.quantity);
      }
    });

    // 3. Swallows: hold one single-portion swallow on the first line, else own line.
    swallows.forEach((s, idx) => {
      const primary = itemLines[0];
      if (idx === 0 && primary && primary.swallowName === null && s.quantity === 1) {
        primary.swallowName = s.name_snapshot;
        primary.componentIds.push(s.id);
        componentLinks.push({ componentId: s.id, target: "order_line", orderLineRef: primary.ref, linkRole: "swallow" });
      } else {
        newLine(s, "anchor", q * s.quantity);
      }
    });

    // 4. Proteins → order_protein_lines on the first line of the item.
    if (proteins.length > 0) {
      const primary = itemLines[0];
      if (!primary) {
        warnings.push(
          `Item ${item.id} has protein components but no meal line to attach them to; proteins left unlinked.`,
        );
        for (const p of proteins) {
          componentLinks.push({ componentId: p.id, target: "unlinked", orderLineRef: null, linkRole: null });
        }
      } else {
        for (const p of proteins) {
          primary.proteinLines.push({
            componentId: p.id,
            proteinType: p.name_snapshot,
            quantityPerMeal: p.quantity,
            cut: p.cut ?? null,
            size: p.size ?? null,
            subtype: p.subtype ?? null,
          });
          primary.componentIds.push(p.id);
          componentLinks.push({ componentId: p.id, target: "protein_line", orderLineRef: primary.ref, linkRole: "protein" });
        }
      }
    }

    // 5. Add-ons: drinks / non-kitchen extras → add-on summary (never order_line).
    for (const a of addons) {
      addonSummary.push({
        componentId: a.id,
        directOrderItemId: item.id,
        name: a.name_snapshot,
        componentType: a.component_type,
        quantityPerItem: a.quantity,
        quantity: a.quantity * q,
      });
      componentLinks.push({ componentId: a.id, target: "addon_summary", orderLineRef: null, linkRole: null });
    }

    orderLines.push(...itemLines);
  }

  return { directOrderId: input.directOrderId, orderLines, addonSummary, componentLinks, warnings };
}

// ─── Plan validation & summary (for tests and safety checks) ──────────────────

export type PlanValidation = {
  ok: boolean;
  /** Component ids that were linked more than once (double-count risk). */
  duplicates: string[];
  /** Input component ids that never appeared in the plan. */
  missing: string[];
};

/** Assert every input component is represented exactly once across the links. */
export function validateExplosionPlan(input: ExplosionInput, plan: ExplosionPlan): PlanValidation {
  const inputIds = new Set<string>();
  for (const item of input.items) for (const c of item.components) inputIds.add(c.id);

  const seen = new Map<string, number>();
  for (const link of plan.componentLinks) {
    seen.set(link.componentId, (seen.get(link.componentId) ?? 0) + 1);
  }

  const duplicates = [...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id);
  const missing = [...inputIds].filter((id) => !seen.has(id));
  return { ok: duplicates.length === 0 && missing.length === 0, duplicates, missing };
}

export type PlanSummary = {
  /** Meal/side/swallow production counts by name (effective, × line quantities). */
  mealCounts: Record<string, number>;
  /** Protein production counts by type (effective pieces). */
  proteinCounts: Record<string, number>;
  /** Add-on counts by name (packing / sales). */
  addonCounts: Record<string, number>;
};

/**
 * Summarise a plan the way the kitchen engine would: meal name, held side, and
 * held swallow each count × the line quantity; protein pieces = per-meal quantity
 * × line quantity; add-ons are counted separately.
 */
export function summarisePlan(plan: ExplosionPlan): PlanSummary {
  const mealCounts: Record<string, number> = {};
  const proteinCounts: Record<string, number> = {};
  const addonCounts: Record<string, number> = {};

  const bump = (bag: Record<string, number>, key: string, n: number) => {
    bag[key] = (bag[key] ?? 0) + n;
  };

  for (const line of plan.orderLines) {
    bump(mealCounts, line.mealNameRaw, line.quantity);
    if (line.sideName) bump(mealCounts, line.sideName, line.quantity);
    if (line.swallowName) bump(mealCounts, line.swallowName, line.quantity);
    for (const p of line.proteinLines) {
      bump(proteinCounts, p.proteinType, p.quantityPerMeal * line.quantity);
    }
  }

  for (const a of plan.addonSummary) bump(addonCounts, a.name, a.quantity);

  return { mealCounts, proteinCounts, addonCounts };
}
