// Structured retail component (side / drink / extra) master administration.
// Server-only, service-role. Main/soup/protein/swallow are sourced from the
// existing menu structures (menu_item, protein_option, swallow_option) and are
// NOT stored here — the migration schema restricts menu_components to
// side/drink/extra. Every category is independently orderable; no mandatory-meal
// rule is imposed anywhere.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { MenuComponent, ComponentType, OperationalTreatment } from "@/lib/direct-order-types";
import {
  firstFailure,
  validateMenuComponentCategory,
  validateName,
  validateOperationalTreatment,
  type ValidationResult,
} from "@/lib/direct-config-validation";

const UNITS = ["Scoops", "Grams", "Slices", "Pieces", "Each"] as const;
type Unit = (typeof UNITS)[number];

function ensure(result: ValidationResult) {
  if (!result.ok) throw new Error(result.error);
}

export type CreateMenuComponentInput = {
  component_type: ComponentType;
  name: string;
  description?: string | null;
  meal_category_id?: string | null;
  default_unit?: Unit;
  default_operational_treatment?: OperationalTreatment;
  status?: "active" | "inactive";
  image_ref?: string | null;
  sort_order?: number;
  created_by?: string | null;
};

export async function fetchMenuComponents(filters?: {
  category?: ComponentType;
  activeOnly?: boolean;
}): Promise<MenuComponent[]> {
  const supabase = createSupabaseServiceClient();
  let query = supabase.from("menu_components").select("*").order("component_type").order("sort_order");
  if (filters?.category) query = query.eq("component_type", filters.category);
  if (filters?.activeOnly) query = query.eq("status", "active");
  const { data, error } = await query;
  if (error) throw new Error(`Failed to load menu components: ${error.message}`);
  return (data ?? []) as MenuComponent[];
}

function validateUnit(u: unknown): ValidationResult {
  if (u === undefined || u === null) return { ok: true };
  return UNITS.includes(u as Unit)
    ? { ok: true }
    : { ok: false, error: `Unit must be one of: ${UNITS.join(", ")}.` };
}

export async function createMenuComponent(input: CreateMenuComponentInput): Promise<MenuComponent> {
  ensure(
    firstFailure(
      validateName(input.name, "Component name"),
      validateMenuComponentCategory(input.component_type),
      validateOperationalTreatment(input.default_operational_treatment ?? "addon_summary"),
      validateUnit(input.default_unit),
    ),
  );
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("menu_components")
    .insert({
      component_type: input.component_type,
      name: input.name.trim(),
      description: input.description ?? null,
      meal_category_id: input.meal_category_id ?? null,
      default_unit: input.default_unit ?? "Each",
      default_operational_treatment: input.default_operational_treatment ?? "addon_summary",
      status: input.status ?? "active",
      image_ref: input.image_ref ?? null,
      sort_order: input.sort_order ?? 0,
      created_by: input.created_by ?? null,
    })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error(`A ${input.component_type} named "${input.name.trim()}" already exists.`);
    }
    throw new Error(`Failed to create component: ${error?.message ?? "unknown"}`);
  }
  return data as MenuComponent;
}

export type UpdateMenuComponentInput = Partial<
  Pick<
    CreateMenuComponentInput,
    | "component_type"
    | "name"
    | "description"
    | "meal_category_id"
    | "default_unit"
    | "default_operational_treatment"
    | "status"
    | "image_ref"
    | "sort_order"
  >
> & { updated_by?: string | null };

export async function updateMenuComponent(
  id: string,
  patch: UpdateMenuComponentInput,
): Promise<MenuComponent> {
  if (patch.name !== undefined) ensure(validateName(patch.name, "Component name"));
  if (patch.component_type !== undefined)
    ensure(validateMenuComponentCategory(patch.component_type));
  if (patch.default_operational_treatment !== undefined)
    ensure(validateOperationalTreatment(patch.default_operational_treatment));
  if (patch.default_unit !== undefined) ensure(validateUnit(patch.default_unit));

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("menu_components")
    .update({
      ...(patch.component_type !== undefined ? { component_type: patch.component_type } : {}),
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.meal_category_id !== undefined ? { meal_category_id: patch.meal_category_id } : {}),
      ...(patch.default_unit !== undefined ? { default_unit: patch.default_unit } : {}),
      ...(patch.default_operational_treatment !== undefined
        ? { default_operational_treatment: patch.default_operational_treatment }
        : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.image_ref !== undefined ? { image_ref: patch.image_ref } : {}),
      ...(patch.sort_order !== undefined ? { sort_order: patch.sort_order } : {}),
      updated_at: new Date().toISOString(),
      updated_by: patch.updated_by ?? null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update component: ${error?.message ?? "unknown"}`);
  return data as MenuComponent;
}

/** Deactivate rather than hard-delete (components may be referenced by combos). */
export async function deactivateMenuComponent(id: string): Promise<MenuComponent> {
  return updateMenuComponent(id, { status: "inactive" });
}
