// Types for the Meal Portioning & Kitchen Quantity Estimation module (Phase 1).
// Complements lib/portion-types.ts (FR 5.3/5.10/5.11 portion profiles), which
// remains the home of PortionProfile / PortionComponent / production-run types.

// ─── Vocabulary ───────────────────────────────────────────────────────────────

/**
 * Meal category name. Categories are admin-configurable data (the
 * meal_categories Meal Category Master, migration 030) — never a hardcoded
 * union. Validation happens against the master at write/calculation time.
 */
export type PortionCategory = string;

/** Counting units — these remain a controlled list (units are not configurable). */
export type PortionUnit = "Scoops" | "Grams" | "Slices" | "Pieces";

/** Chicken cut labels. Cut N = 1/N of a whole chicken. */
export type ChickenCut = "Cut 4" | "Cut 8" | "Cut 10";

/** Turkey sizes. Default when unstated: "Large". */
export type TurkeySize = "Small" | "Large";

export const TURKEY_DEFAULT_SIZE: TurkeySize = "Large";

/** Default fish type applied when an order does not state one. */
export const FISH_DEFAULT_SUBTYPE = "Hake";

/** Fraction of a whole chicken represented by one piece of each cut. */
export const CHICKEN_CUT_FRACTIONS: Record<ChickenCut, number> = {
  "Cut 4": 1 / 4,
  "Cut 8": 1 / 8,
  "Cut 10": 1 / 10,
};

// ─── Database row types (migration 029) ──────────────────────────────────────

/** One row of the Meal Category Master (meal_categories, migration 030). */
export type MealCategory = {
  id: string;
  name: string;
  default_unit: PortionUnit;
  status: "Active" | "Inactive";
  sort_order: number;
  created_at: string;
  updated_at: string | null;
};

export type MealCategoryMapping = {
  id: string;
  meal_name: string;
  /** Denormalised category name (kept in sync with meal_category_id). */
  meal_category: string;
  /** FK to meal_categories; null only on pre-030 legacy rows. */
  meal_category_id: string | null;
  unit: PortionUnit;
  status: "Active" | "Inactive";
  created_at: string;
  updated_at: string | null;
};

export type PortionProteinRule = {
  id: string;
  portion_profile_id: string;
  protein_type: string;
  default_quantity: number;
  unit: "Pieces" | "Cuts";
  default_cut: string | null;
  default_size: string | null;
  default_subtype: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
};

export type OrderProteinLine = {
  id: string;
  order_line_id: string;
  protein_type: string;
  quantity: number;
  unit: string;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  is_from_default: boolean;
  source: "parsed" | "manual" | "default";
  created_at: string;
};

// ─── Assumption / exception reporting ────────────────────────────────────────

export type AssumptionSeverity = "Assumption" | "Warning" | "Error";

/**
 * One row of the Exception / Assumption Report.
 * Severity semantics:
 *   Assumption — safe default applied; included in totals.
 *   Warning    — included in totals but needs review.
 *   Error      — excluded from production totals; clearly flagged.
 */
export type CalculationAssumption = {
  service_day: string;
  customer_id: string | null;
  customer_name?: string;
  order_line_id: string | null;
  order_ref: string | null;
  meal_name: string | null;
  issue: string;
  system_action: string;
  severity: AssumptionSeverity;
};

// ─── Protein parsing / resolution ────────────────────────────────────────────

/** A protein line as parsed from raw order text, before defaults are applied. */
export type ParsedProteinLine = {
  /** Canonical protein name (matched against the protein vocabulary). */
  proteinType: string;
  /** Explicit quantity from the text, or null when unstated. */
  quantity: number | null;
  /** Explicit chicken cut ("Cut 4" | "Cut 8" | "Cut 10"), or null. */
  cut: ChickenCut | null;
  /** Explicit turkey size, or null. */
  size: TurkeySize | null;
  /** Explicit fish type (e.g. "Titus"), or null. */
  subtype: string | null;
};

/** A protein line after customer defaults and global rules are applied. */
export type ResolvedProteinLine = {
  proteinType: string;
  quantity: number;
  unit: string;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  /** True when quantity or variant came from a default rather than the order. */
  isFromDefault: boolean;
  /**
   * Whole-chicken equivalent for chicken lines with a known cut
   * (quantity × cut fraction); null for everything else.
   */
  wholeChickenEquivalent: number | null;
};

// ─── Kitchen Production Summary report ───────────────────────────────────────

/** One row of the Meal / Side Summary table. */
export type MealSummaryLine = {
  meal_name: string;
  meal_category: PortionCategory;
  order_count: number;
  portion_per_order: number;
  total_required: number;
  unit: string;
  /** For gram-based items: total in kg (total_required / 1000). */
  total_kg: number | null;
};

/** One row of the Protein Summary table. */
export type ProteinSummaryLine = {
  protein_type: string;
  /** Variant / cut / size / type label, or "Standard". */
  variant: string;
  order_count: number;
  portion_per_order: number;
  total_required: number;
  unit: string;
  /** Human-readable kitchen equivalent, e.g. "12.5 whole chickens". */
  kitchen_equivalent: string;
};

export type CustomerKitchenSummary = {
  customer_id: string;
  customer_name: string;
  service_day: string;
  meal_lines: MealSummaryLine[];
  protein_lines: ProteinSummaryLine[];
};

export type KitchenProductionSummary = {
  service_day: string;
  generated_at: string;
  customers: CustomerKitchenSummary[];
  assumptions: CalculationAssumption[];
  summary: {
    total_orders: number;
    customer_count: number;
    assumption_count: number;
    warning_count: number;
    error_count: number;
  };
};

// ─── Packing / Customer Manifest ─────────────────────────────────────────────

export type ManifestRow = {
  serial: number;
  name: string;
  customer_name: string;
  location: string | null;
  department: string | null;
  meal: string;
  protein1: string | null;
  protein2: string | null;
  protein3: string | null;
  side: string | null;
  notes: string | null;
  source: "Uploaded" | "Manual" | "Special";
};
