// Pure validation for the Direct Customer Ordering administration module
// (Activity 5). No database import — server services call these before writing,
// and the same functions are unit tested directly.
//
// Business rule (unrestricted customisation): validation must NEVER require a
// main meal, soup, protein, side, swallow, or a minimum number of categories.
// A combo/customised order may contain any structurally valid combination.

import type { ComponentType, OperationalTreatment } from "@/lib/direct-order-types";

export type ValidationResult = { ok: true } | { ok: false; error: string };

const OK: ValidationResult = { ok: true };
const fail = (error: string): ValidationResult => ({ ok: false, error });

/** menu_components master only holds side/drink/extra (migration 031). Main, soup,
 *  protein and swallow are sourced from existing menu structures, not here. */
export const MENU_COMPONENT_TYPES: readonly ComponentType[] = ["side", "drink", "extra"];

/** Combo components may reference any of the seven retail component categories. */
export const COMBO_COMPONENT_TYPES: readonly ComponentType[] = [
  "main",
  "soup",
  "protein",
  "side",
  "swallow",
  "drink",
  "extra",
];

export const OPERATIONAL_TREATMENTS: readonly OperationalTreatment[] = [
  "kitchen_line",
  "protein_line",
  "addon_summary",
];

// ─── Field validators ─────────────────────────────────────────────────────────

export function validateName(name: unknown, label = "Name"): ValidationResult {
  if (typeof name !== "string" || name.trim().length === 0) {
    return fail(`${label} is required.`);
  }
  if (name.trim().length > 200) return fail(`${label} must be 200 characters or fewer.`);
  return OK;
}

export function validateMenuComponentCategory(type: unknown): ValidationResult {
  if (typeof type !== "string" || !MENU_COMPONENT_TYPES.includes(type as ComponentType)) {
    return fail(`Component category must be one of: ${MENU_COMPONENT_TYPES.join(", ")}.`);
  }
  return OK;
}

export function validateComboComponentCategory(type: unknown): ValidationResult {
  if (typeof type !== "string" || !COMBO_COMPONENT_TYPES.includes(type as ComponentType)) {
    return fail(`Component category must be one of: ${COMBO_COMPONENT_TYPES.join(", ")}.`);
  }
  return OK;
}

export function validateOperationalTreatment(t: unknown): ValidationResult {
  if (typeof t !== "string" || !OPERATIONAL_TREATMENTS.includes(t as OperationalTreatment)) {
    return fail(`Operational treatment must be one of: ${OPERATIONAL_TREATMENTS.join(", ")}.`);
  }
  return OK;
}

export function validatePositiveQuantity(q: unknown, label = "Quantity"): ValidationResult {
  const n = Number(q);
  if (!Number.isFinite(n) || n <= 0) return fail(`${label} must be greater than zero.`);
  return OK;
}

export function validatePositivePrice(p: unknown, label = "Price"): ValidationResult {
  const n = Number(p);
  if (!Number.isFinite(n) || n <= 0) return fail(`${label} must be greater than zero.`);
  return OK;
}

export function validateNonNegativeFee(f: unknown, label = "Delivery fee"): ValidationResult {
  const n = Number(f);
  if (!Number.isFinite(n) || n < 0) return fail(`${label} must be zero or greater.`);
  return OK;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateEffectiveDateRange(
  from: unknown,
  to: unknown,
): ValidationResult {
  if (typeof from !== "string" || !ISO_DATE.test(from)) {
    return fail("Effective-from must be a valid date (YYYY-MM-DD).");
  }
  if (to === null || to === undefined || to === "") return OK;
  if (typeof to !== "string" || !ISO_DATE.test(to)) {
    return fail("Effective-to must be a valid date (YYYY-MM-DD).");
  }
  if (to < from) return fail("Effective-to must not be before effective-from.");
  return OK;
}

/** A cutoff timestamp must be a parseable ISO datetime. */
export function validateCutoff(ts: unknown): ValidationResult {
  if (ts === null || ts === undefined || ts === "") return OK; // optional
  if (typeof ts !== "string") return fail("Cutoff must be a valid timestamp.");
  const t = Date.parse(ts);
  if (Number.isNaN(t)) return fail("Cutoff must be a valid timestamp.");
  return OK;
}

// ─── Cross-row rules ──────────────────────────────────────────────────────────

/**
 * Enforce a single active default price list. Given the existing lists and the
 * incoming (create or update) list, fail if the incoming would be a second
 * active default.
 */
export function assertSingleActiveDefault(
  existing: Array<{ id: string; is_default: boolean; status: string }>,
  incoming: { id?: string; is_default: boolean; status: string },
): ValidationResult {
  if (!(incoming.is_default && incoming.status === "active")) return OK;
  const conflict = existing.some(
    (l) => l.id !== incoming.id && l.is_default && l.status === "active",
  );
  return conflict
    ? fail("Another active default price list already exists. Deactivate it first.")
    : OK;
}

type ComboComponentRef = {
  component_type: ComponentType;
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
};

/** A stable key identifying "the same" combo component (for duplicate detection). */
export function comboComponentKey(c: ComboComponentRef): string {
  const ref =
    c.menu_item_id ??
    c.menu_component_id ??
    (c.protein_name ?? c.swallow_name ?? "").toLowerCase();
  return `${c.component_type}::${ref}`;
}

/**
 * A combo must not list the same component twice (use a quantity instead).
 * Two DIFFERENT components of the same category (e.g. Dodo + Salad) are allowed.
 */
export function validateNoDuplicateComboComponents(
  components: ComboComponentRef[],
): ValidationResult {
  const seen = new Set<string>();
  for (const c of components) {
    const key = comboComponentKey(c);
    if (seen.has(key)) {
      return fail("A combo cannot list the same component twice — use a quantity instead.");
    }
    seen.add(key);
  }
  return OK;
}

/** A combo must contain at least one component (any category — no meal required). */
export function validateComboHasComponents(components: unknown[]): ValidationResult {
  if (!Array.isArray(components) || components.length === 0) {
    return fail("A combo must contain at least one component.");
  }
  return OK;
}

/**
 * Main meals and soups must be a STRUCTURED menu_item reference — never a
 * free-typed name. Protein/side/swallow/drink/extra are unaffected, so protein-
 * only, side-only, swallow-only and drink-only combos remain valid.
 */
export function validateComboComponentStructuredRef(c: {
  component_type: ComponentType;
  menu_item_id?: string | null;
}): ValidationResult {
  if ((c.component_type === "main" || c.component_type === "soup") && !c.menu_item_id) {
    return fail("Main meals and soups must reference a published menu item.");
  }
  return OK;
}

/** A retail price must carry the reference that matches its priceable_type. */
export function validateRetailPriceableRef(input: {
  priceable_type: "menu_item" | "menu_component" | "protein" | "swallow";
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
}): ValidationResult {
  switch (input.priceable_type) {
    case "menu_item":
      return input.menu_item_id ? OK : fail("A menu item is required.");
    case "menu_component":
      return input.menu_component_id ? OK : fail("A menu component is required.");
    case "protein":
      return input.protein_name?.trim() ? OK : fail("A protein name is required.");
    case "swallow":
      return input.swallow_name?.trim() ? OK : fail("A swallow name is required.");
    default:
      return fail("Invalid priceable type.");
  }
}

/** Run a list of results; return the first failure, or ok. */
export function firstFailure(...results: ValidationResult[]): ValidationResult {
  for (const r of results) if (!r.ok) return r;
  return OK;
}
