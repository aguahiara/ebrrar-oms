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
// Unrestricted customised ordering
// --------------------------------
// A customised group need NOT contain a main meal or soup. Every component type
// (main, soup, protein, side, swallow, drink, extra) is planned independently:
//
//   • Each kitchen main/soup → its own operational line (grouping preserved via
//     direct_order_items; operational lines may differ and are linked through
//     direct_order_component_lines).
//   • Sides / swallows → held on a MEAL/soup line only when that accurately
//     represents the selection and does not lose quantity (single portion, slot
//     free); otherwise each gets its own production-counted line.
//   • Proteins → order_protein_lines ONLY on a main/soup line whose quantity
//     equals the item quantity (so the kitchen multiplies to the exact total).
//     Proteins never attach to a side, swallow, other-kitchen, drink or add-on
//     line. When no compatible main/soup line exists (protein-only, protein+side,
//     protein+swallow, protein+drink, or a quantity mismatch) a dedicated
//     PROTEIN-CARRIER line is created. The carrier has NO meal name, so it is
//     never counted as a meal — it only carries the protein (order_protein_lines
//     requires an order_line parent) and is persisted with a "Standalone Protein"
//     note and order_source = 'direct_customer'.
//   • Drinks / non-kitchen extras → add-on summary (never an order_line) unless
//     an extra is explicitly configured operational_treatment='kitchen_line',
//     in which case it becomes its own production-counted line.

import type {
  ComponentType,
  ItemType,
  OperationalTreatment,
} from "./direct-order-types";

/**
 * Note persisted on a protein-carrier order line (order_line.line_notes) and
 * rendered on customer/packaging displays instead of a blank meal name.
 */
export const STANDALONE_PROTEIN_LABEL = "Standalone Protein";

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

/** What an operational line represents. 'protein_carrier' is never a meal. */
export type AnchorKind = "meal" | "kitchen_extra" | "side" | "swallow" | "protein_carrier";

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
  anchorKind: AnchorKind;
  menuItemId: string | null;
  /**
   * Operational meal name. NULL for a protein-carrier line: it must be persisted
   * as an empty meal name (order_line.meal_name_raw = '') so the kitchen meal
   * accumulator skips it (no false meal count) while order_protein_lines still
   * count the protein.
   */
  mealNameRaw: string | null;
  /**
   * Note to persist on order_line.line_notes. "Standalone Protein" for a
   * protein-carrier line; null otherwise.
   */
  lineNote: string | null;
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
  linkRole: "anchor" | "side" | "swallow" | "protein" | "protein_carrier" | null;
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

    const pushLine = (line: PlannedOrderLine) => {
      // ref must be unique across the whole plan and stable per run.
      line.ref = `${item.id}#L${orderLines.length + itemLines.length}`;
      itemLines.push(line);
      return line;
    };

    const anchorLine = (
      c: ExplosionInputComponent,
      kind: Exclude<AnchorKind, "protein_carrier">,
    ): PlannedOrderLine => {
      const line = pushLine({
        ref: "",
        directOrderItemId: item.id,
        anchorKind: kind,
        menuItemId: c.menu_item_id,
        mealNameRaw: c.name_snapshot,
        lineNote: null,
        sideName: null,
        swallowName: null,
        quantity: q * c.quantity,
        proteinLines: [],
        componentIds: [c.id],
      });
      componentLinks.push({ componentId: c.id, target: "order_line", orderLineRef: line.ref, linkRole: "anchor" });
      return line;
    };

    // 1. Kitchen anchors: main/soup, then any other kitchen-treated component
    //    (e.g. an extra explicitly configured for production).
    for (const a of anchors) anchorLine(a, "meal");
    for (const a of otherKitchen) anchorLine(a, "kitchen_extra");

    const firstMealLine = () => itemLines.find((l) => l.anchorKind === "meal");

    // 2. Sides: hold ONE single-portion side on a meal line; the rest (and all
    //    standalone/multi-portion sides) get their own production-counted lines.
    let sideHeld = false;
    for (const s of sides) {
      const meal = firstMealLine();
      if (!sideHeld && meal && meal.sideName === null && s.quantity === 1) {
        meal.sideName = s.name_snapshot;
        meal.componentIds.push(s.id);
        componentLinks.push({ componentId: s.id, target: "order_line", orderLineRef: meal.ref, linkRole: "side" });
        sideHeld = true;
      } else {
        anchorLine(s, "side");
      }
    }

    // 3. Swallows: hold ONE single-portion swallow on a meal/soup line; the rest
    //    (and all standalone/multi-portion swallows) get their own lines.
    let swallowHeld = false;
    for (const s of swallows) {
      const meal = firstMealLine();
      if (!swallowHeld && meal && meal.swallowName === null && s.quantity === 1) {
        meal.swallowName = s.name_snapshot;
        meal.componentIds.push(s.id);
        componentLinks.push({ componentId: s.id, target: "order_line", orderLineRef: meal.ref, linkRole: "swallow" });
        swallowHeld = true;
      } else {
        anchorLine(s, "swallow");
      }
    }

    // 4. Proteins → order_protein_lines. A protein may attach to a main/soup line
    //    ONLY when that line's quantity equals the item quantity, i.e. the meal's
    //    per-item quantity is 1 so the kitchen multiplies protein × line quantity
    //    to the exact total. Proteins NEVER attach to side, swallow, other-kitchen
    //    or add-on lines. Otherwise (protein-only, protein+side, protein+swallow,
    //    or a quantity mismatch such as a 2-portion main) a dedicated
    //    protein-carrier line (quantity = item quantity) holds them exactly.
    if (proteins.length > 0) {
      const mealHost = itemLines.find((l) => l.anchorKind === "meal" && l.quantity === q);
      const host =
        mealHost ??
        pushLine({
          ref: "",
          directOrderItemId: item.id,
          anchorKind: "protein_carrier",
          menuItemId: null,
          mealNameRaw: null, // persisted as order_line.meal_name_raw = ''
          lineNote: STANDALONE_PROTEIN_LABEL,
          sideName: null,
          swallowName: null,
          quantity: q,
          proteinLines: [],
          componentIds: [],
        });
      const role = host.anchorKind === "protein_carrier" ? "protein_carrier" : "protein";
      for (const p of proteins) {
        host.proteinLines.push({
          componentId: p.id,
          proteinType: p.name_snapshot,
          quantityPerMeal: p.quantity,
          cut: p.cut ?? null,
          size: p.size ?? null,
          subtype: p.subtype ?? null,
        });
        host.componentIds.push(p.id);
        componentLinks.push({ componentId: p.id, target: "protein_line", orderLineRef: host.ref, linkRole: role });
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

// ─── Combo operational-treatment preview (read-only, no persistence) ──────────
// Uses the same planExplosion logic to show admins how each combo component will
// LATER be treated operationally, without persisting any order_batch/order_line.

export type ComboComponentPreviewInput = {
  id: string;
  component_type: ComponentType;
  operational_treatment: OperationalTreatment;
  name_snapshot: string;
  quantity: number;
};

export type ComboComponentTreatment =
  | "anchor_kitchen_line"
  | "protein_attachment"
  | "protein_carrier"
  | "side"
  | "swallow"
  | "structured_addon"
  | "other_kitchen_line";

export type ComboTreatmentRow = {
  componentId: string;
  name: string;
  componentType: ComponentType;
  quantity: number;
  treatment: ComboComponentTreatment;
};

/**
 * Predict each combo component's future operational treatment for a single
 * combo unit. Read-only — writes nothing.
 */
export function previewComboOperationalTreatment(
  components: ComboComponentPreviewInput[],
): ComboTreatmentRow[] {
  const input: ExplosionInput = {
    directOrderId: "preview",
    items: [
      {
        id: "combo",
        item_type: "combo",
        quantity: 1,
        components: components.map((c) => ({
          id: c.id,
          component_type: c.component_type,
          operational_treatment: c.operational_treatment,
          name_snapshot: c.name_snapshot,
          menu_item_id: null,
          menu_component_id: null,
          quantity: c.quantity,
        })),
      },
    ],
  };

  const plan = planExplosion(input);
  const lineByRef = new Map(plan.orderLines.map((l) => [l.ref, l]));
  const linkByComponent = new Map(plan.componentLinks.map((l) => [l.componentId, l]));

  return components.map((c) => {
    const link = linkByComponent.get(c.id);
    let treatment: ComboComponentTreatment = "other_kitchen_line";
    if (link) {
      if (link.target === "addon_summary") {
        treatment = "structured_addon";
      } else if (link.target === "protein_line") {
        const host = link.orderLineRef ? lineByRef.get(link.orderLineRef) : undefined;
        treatment = host?.anchorKind === "protein_carrier" ? "protein_carrier" : "protein_attachment";
      } else if (link.target === "order_line") {
        if (link.linkRole === "side") treatment = "side";
        else if (link.linkRole === "swallow") treatment = "swallow";
        else {
          const line = link.orderLineRef ? lineByRef.get(link.orderLineRef) : undefined;
          if (line?.anchorKind === "meal") treatment = "anchor_kitchen_line";
          else if (line?.anchorKind === "side") treatment = "side";
          else if (line?.anchorKind === "swallow") treatment = "swallow";
          else treatment = "other_kitchen_line";
        }
      }
    }
    return {
      componentId: c.id,
      name: c.name_snapshot,
      componentType: c.component_type,
      quantity: c.quantity,
      treatment,
    };
  });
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
 * Summarise a plan the way the kitchen engine would: a line's meal name, held
 * side, and held swallow each count × the line quantity; protein pieces =
 * per-meal quantity × line quantity; add-ons are counted separately. Lines with
 * no meal name (protein carriers) never contribute a meal count.
 */
export function summarisePlan(plan: ExplosionPlan): PlanSummary {
  const mealCounts: Record<string, number> = {};
  const proteinCounts: Record<string, number> = {};
  const addonCounts: Record<string, number> = {};

  const bump = (bag: Record<string, number>, key: string, n: number) => {
    bag[key] = (bag[key] ?? 0) + n;
  };

  for (const line of plan.orderLines) {
    if (line.mealNameRaw) bump(mealCounts, line.mealNameRaw, line.quantity);
    if (line.sideName) bump(mealCounts, line.sideName, line.quantity);
    if (line.swallowName) bump(mealCounts, line.swallowName, line.quantity);
    for (const p of line.proteinLines) {
      bump(proteinCounts, p.proteinType, p.quantityPerMeal * line.quantity);
    }
  }

  for (const a of plan.addonSummary) bump(addonCounts, a.name, a.quantity);

  return { mealCounts, proteinCounts, addonCounts };
}
