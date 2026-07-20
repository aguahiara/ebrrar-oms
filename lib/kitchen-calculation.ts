/**
 * Kitchen quantity calculation core (Phase 1).
 *
 * Pure functions — no database access. All inputs are pre-fetched by
 * lib/kitchen-summary.ts and passed in, so this module is fully
 * unit-testable. Follows lib/parse-order.ts's convention of avoiding "@/"
 * path aliases so vitest can load it.
 *
 * Responsibilities:
 *   • Group order lines by customer → meal / side / swallow and resolve each
 *     against meal_category_mappings and the customer's portion profile.
 *   • Break every line's protein choice into protein lines (explicit
 *     order_protein_lines rows when present, otherwise parsed from the flat
 *     protein text) and resolve defaults via lib/protein-rules.ts.
 *   • Multiply order counts by portion quantities. Batch manual orders carry
 *     their count in order_line.quantity, so quantity is always summed —
 *     a batch of 10 meals contributes 10 portions (spec scenario 6).
 *   • Record every assumption. Error-severity items are EXCLUDED from
 *     production totals (spec §8); Assumption/Warning items are included.
 */

import { parseOrderText } from "./parse-order";
import {
  chickenWholeEquivalent,
  identifyProteinType,
  kitchenEquivalentLabel,
  proteinVariantLabel,
  resolveProteinText,
} from "./protein-rules";
import type {
  CalculationAssumption,
  CustomerKitchenSummary,
  KitchenProductionSummary,
  MealCategory,
  MealCategoryMapping,
  MealSummaryLine,
  OrderProteinLine,
  PortionProteinRule,
  ProteinSummaryLine,
} from "./kitchen-types";

// ─── Input types ──────────────────────────────────────────────────────────────

/** One order line, pre-joined with its menu item and explicit protein rows. */
export type CalcOrderLine = {
  id: string;
  /** Canonical meal name (menu_item.canonical_name), or null when unmatched. */
  meal_name: string | null;
  /** Raw meal text — used for reporting when no canonical name exists. */
  meal_name_raw: string | null;
  swallow_name: string | null;
  side_name: string | null;
  /** Flat protein text (order_line.protein_raw ?? protein_name). */
  protein_text: string | null;
  /** Row order count. Manual batch orders store their count here. */
  quantity: number;
  employee_ref: string | null;
  /** Explicit multi-protein rows from order_protein_lines (may be empty). */
  protein_lines: OrderProteinLine[];
};

/** A meal-category portion from the customer's active portion profile. */
export type CalcMealPortion = {
  meal_category: string;
  quantity: number;
  unit: string;
};

export type CalcCustomer = {
  customer_id: string;
  customer_name: string;
  /** False when no active portion profile exists for the service day. */
  has_active_profile: boolean;
  /** Meal-category portions from the active profile (empty when none). */
  meal_portions: CalcMealPortion[];
  /** Protein rules from the active profile (empty when none). */
  protein_rules: PortionProteinRule[];
  lines: CalcOrderLine[];
};

export type ComputeKitchenSummaryInput = {
  service_day: string;
  customers: CalcCustomer[];
  mappings: MealCategoryMapping[];
  /** The Meal Category Master — admin-configurable, never hardcoded. */
  categories: MealCategory[];
  /** Extra protein vocabulary (per-day protein_option names). */
  protein_vocab: string[];
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const GENERIC_SWALLOW = "not selected";

function lc(s: string): string {
  return s.trim().toLowerCase();
}

/** Build a lower-cased lookup of ACTIVE meal-category mappings. */
export function buildMappingIndex(
  mappings: MealCategoryMapping[],
): Map<string, MealCategoryMapping> {
  const index = new Map<string, MealCategoryMapping>();
  for (const m of mappings) {
    if (m.status !== "Active") continue;
    index.set(lc(m.meal_name), m);
  }
  return index;
}

/** Sentinel-safe: returns null for blank / "(No protein)" style values. */
function displayMealName(line: CalcOrderLine): string {
  return line.meal_name ?? line.meal_name_raw ?? "(unknown meal)";
}

/** Round to 2 dp for report display without accumulating float noise. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ─── Meal name resolution ─────────────────────────────────────────────────────

/** Tokenise a meal name for subset matching (lowercase, alphanumeric words). */
function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Resolve a meal-name part against the active mappings. Menu names are often
 * full dish descriptions ("Ebrrar Jollof Rice Served with Dodo"), so exact
 * matching alone is not enough:
 *
 *   1. Exact (case-insensitive) match.
 *   2. Token-subset match — every word of the mapping's meal name appears in
 *      the part ("Jollof Rice" ⊂ "Ebrrar Jollof Rice"; "Vegetable Soup" ⊂
 *      "Vegetable Okro Soup"). The most specific mapping (most words) wins.
 *   3. Shorthand fallback — the part's words are contained in exactly ONE
 *      mapping ("Plantain" → "Fried Plantain"). Ambiguous shorthands (e.g.
 *      "Rice", which several rice mappings contain) stay unmapped and are
 *      flagged instead of guessed.
 */
export function resolveMealMapping(
  name: string,
  mappingIndex: Map<string, MealCategoryMapping>,
): MealCategoryMapping | null {
  const exact = mappingIndex.get(lc(name));
  if (exact) return exact;

  const nameTokens = new Set(tokenize(name));
  if (nameTokens.size === 0) return null;

  let best: MealCategoryMapping | null = null;
  let bestTokens = 0;
  for (const m of mappingIndex.values()) {
    const tokens = tokenize(m.meal_name);
    if (tokens.length <= bestTokens) continue;
    if (tokens.every((t) => nameTokens.has(t))) {
      best = m;
      bestTokens = tokens.length;
    }
  }
  if (best) return best;

  const shorthandCandidates: MealCategoryMapping[] = [];
  for (const m of mappingIndex.values()) {
    const tokens = new Set(tokenize(m.meal_name));
    if (tokens.size === 0) continue;
    if ([...nameTokens].every((t) => tokens.has(t))) {
      shorthandCandidates.push(m);
    }
  }
  return shorthandCandidates.length === 1 ? shorthandCandidates[0] : null;
}

// ─── Meal aggregation ─────────────────────────────────────────────────────────

type MealAccumulator = {
  meal_name: string;
  mapping: MealCategoryMapping | null;
  order_count: number;
  /** True when the item only ever appeared as a dish-description add-on. */
  is_add_on: boolean;
};

/**
 * Aggregate one customer's lines into meal/side/swallow item counts.
 *
 * Each line's meal name is decomposed with parseOrderText, so compound dish
 * descriptions ("Eba and Egusi Soup", "Jollof Rice + Plantain") contribute
 * every mapped component. Add-on tokens that are proteins ("…and Chicken")
 * or the generic swallow placeholder are skipped — proteins are handled by
 * the protein pipeline and the real swallow arrives via swallow_name.
 * Mapped items are grouped by mapping, so "Ebrrar Jollof Rice" and plain
 * "Jollof Rice" aggregate into one production row.
 */
function accumulateItems(
  lines: CalcOrderLine[],
  mappingIndex: Map<string, MealCategoryMapping>,
  proteinVocab: string[],
): Map<string, MealAccumulator> {
  const items = new Map<string, MealAccumulator>();

  const add = (
    rawText: string,
    mapping: MealCategoryMapping | null,
    count: number,
    isAddOn: boolean,
  ) => {
    const key = mapping ? `id:${mapping.id}` : `raw:${lc(rawText)}`;
    const existing = items.get(key);
    if (existing) {
      existing.order_count += count;
      if (!isAddOn) existing.is_add_on = false;
    } else {
      items.set(key, {
        meal_name: mapping ? mapping.meal_name : rawText.trim(),
        mapping,
        order_count: count,
        is_add_on: isAddOn,
      });
    }
  };

  for (const line of lines) {
    const count = Math.max(1, line.quantity || 1);
    // Per-line dedupe: "Eba and Egusi Soup" with swallow_name "Eba" must not
    // count Eba twice for the same order.
    const seenMappings = new Set<string>();
    const seenRaw = new Set<string>();

    const addPart = (text: string | null, isAddOn: boolean) => {
      const trimmed = (text ?? "").trim();
      if (!trimmed) return;
      const core = lc(trimmed);
      // Generic swallow placeholder — the actual swallow is in swallow_name.
      if (core === GENERIC_SWALLOW || core === "swallow") return;
      // Protein add-ons ("…and Chicken") belong to the protein pipeline.
      if (isAddOn && identifyProteinType(trimmed, proteinVocab) !== null) return;

      const mapping = resolveMealMapping(trimmed, mappingIndex);
      if (mapping) {
        if (seenMappings.has(mapping.id)) return;
        seenMappings.add(mapping.id);
      } else {
        if (seenRaw.has(core)) return;
        seenRaw.add(core);
      }
      add(trimmed, mapping, count, isAddOn);
    };

    const { mainMeal, addOns } = parseOrderText(displayMealName(line));
    addPart(mainMeal, false);
    for (const addOn of addOns) addPart(addOn, true);

    // Dedicated fields are explicit items, never description add-ons.
    addPart(line.swallow_name, false);
    addPart(line.side_name, false);
  }

  return items;
}

// ─── Main computation ─────────────────────────────────────────────────────────

export function computeKitchenSummary(
  input: ComputeKitchenSummaryInput,
): KitchenProductionSummary {
  const mappingIndex = buildMappingIndex(input.mappings);
  const categoryIndex = new Map(input.categories.map((c) => [lc(c.name), c]));
  const customers: CustomerKitchenSummary[] = [];
  const assumptions: CalculationAssumption[] = [];
  let totalOrders = 0;

  for (const customer of input.customers) {
    if (customer.lines.length === 0) continue;

    const assume = (
      draft: { issue: string; system_action: string; severity: CalculationAssumption["severity"] },
      line?: CalcOrderLine,
      mealName?: string,
    ) => {
      assumptions.push({
        service_day: input.service_day,
        customer_id: customer.customer_id,
        customer_name: customer.customer_name,
        order_line_id: line?.id ?? null,
        order_ref: line?.employee_ref ?? null,
        meal_name: mealName ?? (line ? displayMealName(line) : null),
        ...draft,
      });
    };

    // ── Meal / side summary ──────────────────────────────────────────────────
    const mealLines: MealSummaryLine[] = [];
    const items = accumulateItems(customer.lines, mappingIndex, input.protein_vocab);

    for (const item of items.values()) {
      // Spec §8: no category mapping → Error, excluded from totals.
      // Unmapped dish-description add-ons ("…Served with Ugu Sauce") are a
      // Warning instead: they name the exact failing text without blocking
      // the main meal's totals.
      if (!item.mapping) {
        assume(
          {
            issue: `No meal category mapping for ${item.is_add_on ? "add-on " : ""}"${item.meal_name}"`,
            system_action: item.is_add_on
              ? "Not included in totals — add a mapping if this item should be produced"
              : "Item flagged for review — excluded from production totals",
            severity: item.is_add_on ? "Warning" : "Error",
          },
          undefined,
          item.meal_name,
        );
        continue;
      }

      // §10: mapping points at an Inactive category → Error, excluded.
      const category = categoryIndex.get(lc(item.mapping.meal_category));
      if (category && category.status === "Inactive") {
        assume(
          {
            issue: `Meal category "${item.mapping.meal_category}" is inactive`,
            system_action: "Item flagged for review — excluded from production totals",
            severity: "Error",
          },
          undefined,
          item.meal_name,
        );
        continue;
      }
      // Mapping references a category missing from the master (legacy data) —
      // include it but surface a Warning so the admin can reconcile.
      if (!category) {
        assume(
          {
            issue: `Meal category "${item.mapping.meal_category}" is not in the Meal Category Master`,
            system_action: "Included in totals — add the category under Meal Categories",
            severity: "Warning",
          },
          undefined,
          item.meal_name,
        );
      }

      // Spec scenario 9: no portion profile → Error, no misleading totals.
      if (!customer.has_active_profile) {
        assume(
          {
            issue: `No active portion profile for ${customer.customer_name}`,
            system_action: "Item flagged for review — excluded from production totals",
            severity: "Error",
          },
          undefined,
          item.meal_name,
        );
        continue;
      }

      const portion = customer.meal_portions.find(
        (p) => lc(p.meal_category) === lc(item.mapping!.meal_category),
      );

      if (!portion) {
        assume(
          {
            issue: `Portion profile has no ${item.mapping.meal_category} portion for ${customer.customer_name}`,
            system_action: "Item flagged for review — excluded from production totals",
            severity: "Error",
          },
          undefined,
          item.meal_name,
        );
        continue;
      }

      // §10: unit mismatch between the mapping and the customer's portion
      // rule → Warning. The portion rule's unit drives the totals.
      if (lc(portion.unit) !== lc(item.mapping.unit)) {
        assume(
          {
            issue: `Unit mismatch for "${item.meal_name}": mapping says ${item.mapping.unit}, portion profile says ${portion.unit}`,
            system_action: `Portion profile unit (${portion.unit}) used for totals — review the mapping`,
            severity: "Warning",
          },
          undefined,
          item.meal_name,
        );
      }

      const totalRequired = item.order_count * portion.quantity;
      const isGrams = lc(portion.unit) === "grams" || lc(item.mapping.unit) === "grams";

      mealLines.push({
        meal_name: item.meal_name,
        meal_category: item.mapping.meal_category,
        order_count: item.order_count,
        portion_per_order: portion.quantity,
        total_required: round2(totalRequired),
        unit: portion.unit,
        total_kg: isGrams ? round2(totalRequired / 1000) : null,
      });
    }

    mealLines.sort((a, b) => a.meal_name.localeCompare(b.meal_name));

    // ── Protein summary ──────────────────────────────────────────────────────
    // Group by protein type + variant. order_count counts orders (line
    // quantities); total_required multiplies by per-order protein quantity.
    type ProteinAcc = {
      protein_type: string;
      variant: string;
      order_count: number;
      portion_per_order: number;
      total_required: number;
      unit: string;
      whole_chicken_total: number | null;
    };
    const proteinAcc = new Map<string, ProteinAcc>();

    for (const line of customer.lines) {
      const orderCount = Math.max(1, line.quantity || 1);
      totalOrders += orderCount;

      // Resolve this line's proteins: explicit rows win over parsed text.
      type Resolved = {
        proteinType: string;
        quantity: number;
        unit: string;
        cut: string | null;
        size: string | null;
        subtype: string | null;
      };
      let resolved: Resolved[];

      if (line.protein_lines.length > 0) {
        resolved = line.protein_lines.map((p) => ({
          proteinType: p.protein_type,
          quantity: p.quantity,
          unit: p.unit,
          cut: p.cut,
          size: p.size,
          subtype: p.subtype,
        }));
      } else {
        const { lines: parsed, assumptions: drafts } = resolveProteinText(
          line.protein_text,
          customer.protein_rules,
          input.protein_vocab,
        );
        for (const draft of drafts) assume(draft, line);
        resolved = parsed;
      }

      for (const p of resolved) {
        const variant = proteinVariantLabel(p);
        const key = `${lc(p.proteinType)}||${lc(variant)}`;
        const totalPieces = p.quantity * orderCount;
        const whole = chickenWholeEquivalent(p.cut, totalPieces);

        const existing = proteinAcc.get(key);
        if (existing) {
          existing.order_count += orderCount;
          existing.total_required += totalPieces;
          if (whole !== null) {
            existing.whole_chicken_total = (existing.whole_chicken_total ?? 0) + whole;
          }
        } else {
          proteinAcc.set(key, {
            protein_type: p.proteinType,
            variant,
            order_count: orderCount,
            portion_per_order: p.quantity,
            total_required: totalPieces,
            unit: p.unit,
            whole_chicken_total: whole,
          });
        }
      }
    }

    const proteinLines: ProteinSummaryLine[] = [...proteinAcc.values()]
      .map((acc) => ({
        protein_type: acc.protein_type,
        variant: acc.variant,
        order_count: acc.order_count,
        portion_per_order: acc.portion_per_order,
        total_required: round2(acc.total_required),
        unit: acc.unit,
        kitchen_equivalent: kitchenEquivalentLabel(
          acc.protein_type,
          acc.variant,
          round2(acc.total_required),
          acc.whole_chicken_total !== null ? round2(acc.whole_chicken_total) : null,
        ),
      }))
      .sort(
        (a, b) =>
          a.protein_type.localeCompare(b.protein_type) ||
          a.variant.localeCompare(b.variant),
      );

    customers.push({
      customer_id: customer.customer_id,
      customer_name: customer.customer_name,
      service_day: input.service_day,
      meal_lines: mealLines,
      protein_lines: proteinLines,
    });
  }

  const assumptionCount = assumptions.filter((a) => a.severity === "Assumption").length;
  const warningCount = assumptions.filter((a) => a.severity === "Warning").length;
  const errorCount = assumptions.filter((a) => a.severity === "Error").length;

  return {
    service_day: input.service_day,
    generated_at: new Date().toISOString(),
    customers: customers.sort((a, b) => a.customer_name.localeCompare(b.customer_name)),
    assumptions,
    summary: {
      total_orders: totalOrders,
      customer_count: customers.length,
      assumption_count: assumptionCount,
      warning_count: warningCount,
      error_count: errorCount,
    },
  };
}
