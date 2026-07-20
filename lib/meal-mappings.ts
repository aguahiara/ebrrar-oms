/**
 * Meal category mappings — CRUD helpers (Phase 1 portioning module).
 *
 * meal_category_mappings is the source of truth for which portion category
 * each meal or side name belongs to. Categories are validated against the
 * admin-managed Meal Category Master (meal_categories, migration 030) — no
 * hardcoded category list. The kitchen calculation flags any meal without an
 * Active mapping instead of guessing.
 */

import { supabase } from "@/lib/supabase";
import { fetchMealCategories, MEAL_UNITS } from "@/lib/meal-categories";
import type { MealCategoryMapping } from "@/lib/kitchen-types";

export { MEAL_UNITS };

export type UpsertMealMappingInput = {
  id?: string;
  meal_name: string;
  meal_category: string;
  unit: string;
  status: "Active" | "Inactive";
};

export async function fetchMealCategoryMappings(): Promise<MealCategoryMapping[]> {
  const { data, error } = await supabase
    .from("meal_category_mappings")
    .select("*")
    .order("meal_name");

  if (error) throw new Error(`Failed to load meal category mappings: ${error.message}`);
  return (data ?? []) as MealCategoryMapping[];
}

/**
 * Replaces the full mapping list (delete-then-insert), mirroring
 * replacePortionComponents. Validates against the Meal Category Master
 * before deleting so a bad payload cannot wipe the table. Both
 * meal_category_id and the denormalised meal_category name are written.
 */
export async function replaceMealCategoryMappings(
  inputs: UpsertMealMappingInput[],
): Promise<MealCategoryMapping[]> {
  const categories = await fetchMealCategories();
  const categoryByName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));

  const seen = new Set<string>();
  const rows: Array<{
    meal_name: string;
    meal_category: string;
    meal_category_id: string;
    unit: string;
    status: string;
  }> = [];

  for (const m of inputs) {
    const name = m.meal_name.trim();
    if (!name) throw new Error("Every mapping needs a meal name.");

    const category = categoryByName.get(m.meal_category.trim().toLowerCase());
    if (!category) {
      throw new Error(
        `Unknown meal category for "${name}": ${m.meal_category}. Create it under Meal Categories first.`,
      );
    }
    if (!(MEAL_UNITS as readonly string[]).includes(m.unit)) {
      throw new Error(`Invalid unit for "${name}": ${m.unit}`);
    }

    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate mapping for "${name}".`);
    seen.add(key);

    rows.push({
      meal_name: name,
      meal_category: category.name,
      meal_category_id: category.id,
      unit: m.unit,
      status: m.status,
    });
  }

  const { error: delErr } = await supabase
    .from("meal_category_mappings")
    .delete()
    .not("id", "is", null); // delete all rows
  if (delErr) throw new Error(`Failed to clear mappings: ${delErr.message}`);

  if (rows.length === 0) return [];

  const { data, error } = await supabase
    .from("meal_category_mappings")
    .insert(rows)
    .select();

  if (error) throw new Error(`Failed to save mappings: ${error.message}`);
  return (data ?? []) as MealCategoryMapping[];
}
