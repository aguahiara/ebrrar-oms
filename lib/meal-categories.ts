/**
 * Meal Category Master — CRUD helpers (Phase 1 portioning module, rev. 030).
 *
 * Meal categories are admin-managed data: Catering/Operations admins can add
 * categories (e.g. "Soup" measured in Scoops) without schema or code changes.
 * Categories are referenced by meal_category_mappings.meal_category_id, so
 * saves are upsert-only — rows are never deleted, they are set Inactive.
 * Units remain a controlled list.
 */

import { supabase } from "@/lib/supabase";
import type { MealCategory } from "@/lib/kitchen-types";

export const MEAL_UNITS = ["Scoops", "Grams", "Slices", "Pieces"] as const;

export type UpsertMealCategoryInput = {
  /** Present = update this row; absent = create a new category. */
  id?: string;
  name: string;
  default_unit: string;
  status: "Active" | "Inactive";
  sort_order: number;
};

export async function fetchMealCategories(options?: {
  activeOnly?: boolean;
}): Promise<MealCategory[]> {
  let query = supabase
    .from("meal_categories")
    .select("*")
    .order("sort_order")
    .order("name");

  if (options?.activeOnly) query = query.eq("status", "Active");

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load meal categories: ${error.message}`);
  return (data ?? []) as MealCategory[];
}

/**
 * Saves the full category list: rows with an id are updated, rows without are
 * inserted. Nothing is deleted (mappings reference categories); removing a
 * category from use means marking it Inactive.
 */
export async function saveMealCategories(
  inputs: UpsertMealCategoryInput[],
): Promise<MealCategory[]> {
  const seen = new Set<string>();
  for (const c of inputs) {
    const name = c.name.trim();
    if (!name) throw new Error("Every category needs a name.");
    if (!(MEAL_UNITS as readonly string[]).includes(c.default_unit)) {
      throw new Error(`Invalid unit for "${name}": ${c.default_unit}`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate category "${name}".`);
    seen.add(key);
  }

  for (const c of inputs) {
    const row = {
      name: c.name.trim(),
      default_unit: c.default_unit,
      status: c.status,
      sort_order: c.sort_order,
    };

    if (c.id) {
      const { error } = await supabase
        .from("meal_categories")
        .update({ ...row, updated_at: new Date().toISOString() })
        .eq("id", c.id);
      if (error) throw new Error(`Failed to update "${row.name}": ${error.message}`);
    } else {
      const { error } = await supabase.from("meal_categories").insert(row);
      if (error) throw new Error(`Failed to create "${row.name}": ${error.message}`);
    }
  }

  return fetchMealCategories();
}
