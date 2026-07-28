// Standard fixed-combo administration service. Server-only, service-role.
// Combo + component writes are atomic via the transactional DB functions in
// migration 038 (create_direct_combo / replace_direct_combo_components) so a
// combo is never left half-saved. Combos are FIXED in this release; extras are
// modelled as is_extra components and stay separately purchasable.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { assertMenuItemPublishedGlobal } from "@/lib/menu-catalog";
import type {
  ComponentType,
  DirectCombo,
  DirectComboComponent,
  OperationalTreatment,
} from "@/lib/direct-order-types";
import {
  firstFailure,
  validateComboComponentCategory,
  validateComboComponentStructuredRef,
  validateComboHasComponents,
  validateName,
  validateNoDuplicateComboComponents,
  validateNonNegativeFee,
  validateOperationalTreatment,
  validatePositiveQuantity,
  type ValidationResult,
} from "@/lib/direct-config-validation";

function ensure(result: ValidationResult) {
  if (!result.ok) throw new Error(result.error);
}

export type ComboComponentInput = {
  component_type: ComponentType;
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
  name_snapshot: string;
  default_cut?: string | null;
  default_size?: string | null;
  default_subtype?: string | null;
  quantity: number;
  operational_treatment: OperationalTreatment;
  is_extra?: boolean;
  extra_price?: number;
  sort_order?: number;
};

export type CreateDirectComboInput = {
  name: string;
  description?: string | null;
  image_ref?: string | null;
  fixed_price: number;
  currency?: string;
  status?: "active" | "inactive" | "archived";
  available_from?: string | null;
  available_to?: string | null;
  applicable_menu_version_id?: string | null;
  sort_order?: number;
  created_by?: string | null;
};

function validateComponents(components: ComboComponentInput[]) {
  ensure(validateComboHasComponents(components));
  for (const c of components) {
    ensure(
      firstFailure(
        validateComboComponentCategory(c.component_type),
        validateOperationalTreatment(c.operational_treatment),
        validatePositiveQuantity(c.quantity),
        validateName(c.name_snapshot, "Component name"),
        // Main/soup must be a structured menu_item reference (descriptive name only).
        validateComboComponentStructuredRef(c),
      ),
    );
    if (c.is_extra && c.extra_price !== undefined) {
      ensure(validateNonNegativeFee(c.extra_price, "Extra price"));
    }
  }
  ensure(validateNoDuplicateComboComponents(components));
}

/**
 * Verify every structured menu_item referenced by a combo belongs to a published
 * global menu. Inactive/unpublished items cannot be added to an active combo.
 */
async function validateStructuredMenuItems(
  components: ComboComponentInput[],
  comboIsActive: boolean,
): Promise<void> {
  if (!comboIsActive) return;
  for (const c of components) {
    if ((c.component_type === "main" || c.component_type === "soup") && c.menu_item_id) {
      const check = await assertMenuItemPublishedGlobal(c.menu_item_id);
      if (!check.ok) {
        throw new Error(`"${c.name_snapshot}": ${check.error ?? "invalid menu item"}`);
      }
    }
  }
}

export async function fetchDirectCombos(): Promise<DirectCombo[]> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_combos")
    .select("*")
    .order("sort_order")
    .order("name");
  if (error) throw new Error(`Failed to load combos: ${error.message}`);
  return (data ?? []) as DirectCombo[];
}

export async function fetchDirectComboWithComponents(
  id: string,
): Promise<{ combo: DirectCombo; components: DirectComboComponent[] } | null> {
  const supabase = createSupabaseServiceClient();
  const { data: combo, error } = await supabase
    .from("direct_combos")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load combo: ${error.message}`);
  if (!combo) return null;
  const { data: components, error: cErr } = await supabase
    .from("direct_combo_components")
    .select("*")
    .eq("direct_combo_id", id)
    .order("sort_order");
  if (cErr) throw new Error(`Failed to load combo components: ${cErr.message}`);
  return { combo: combo as DirectCombo, components: (components ?? []) as DirectComboComponent[] };
}

/** Create a combo + its components atomically (transactional DB function). */
export async function createDirectCombo(
  combo: CreateDirectComboInput,
  components: ComboComponentInput[],
): Promise<string> {
  ensure(firstFailure(validateName(combo.name, "Combo name"), validateNonNegativeFee(combo.fixed_price, "Combo price")));
  validateComponents(components);
  await validateStructuredMenuItems(components, (combo.status ?? "active") === "active");

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase.rpc("create_direct_combo", {
    p_combo: {
      name: combo.name.trim(),
      description: combo.description ?? null,
      image_ref: combo.image_ref ?? null,
      fixed_price: combo.fixed_price,
      currency: combo.currency?.trim() || "NGN",
      status: combo.status ?? "active",
      available_from: combo.available_from ?? null,
      available_to: combo.available_to ?? null,
      applicable_menu_version_id: combo.applicable_menu_version_id ?? null,
      sort_order: combo.sort_order ?? 0,
      created_by: combo.created_by ?? null,
    },
    p_components: components.map((c, i) => ({ ...c, sort_order: c.sort_order ?? i })),
  });
  if (error) throw new Error(`Failed to create combo: ${error.message}`);
  return data as string;
}

export type UpdateDirectComboInput = Partial<
  Pick<
    CreateDirectComboInput,
    | "name"
    | "description"
    | "image_ref"
    | "fixed_price"
    | "currency"
    | "status"
    | "available_from"
    | "available_to"
    | "applicable_menu_version_id"
    | "sort_order"
  >
> & { updated_by?: string | null };

/** Update combo metadata only (components are managed via setDirectComboComponents). */
export async function updateDirectCombo(id: string, patch: UpdateDirectComboInput): Promise<DirectCombo> {
  if (patch.name !== undefined) ensure(validateName(patch.name, "Combo name"));
  if (patch.fixed_price !== undefined) ensure(validateNonNegativeFee(patch.fixed_price, "Combo price"));

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("direct_combos")
    .update({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.image_ref !== undefined ? { image_ref: patch.image_ref } : {}),
      ...(patch.fixed_price !== undefined ? { fixed_price: patch.fixed_price } : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency?.trim() || "NGN" } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.available_from !== undefined ? { available_from: patch.available_from } : {}),
      ...(patch.available_to !== undefined ? { available_to: patch.available_to } : {}),
      ...(patch.applicable_menu_version_id !== undefined
        ? { applicable_menu_version_id: patch.applicable_menu_version_id }
        : {}),
      ...(patch.sort_order !== undefined ? { sort_order: patch.sort_order } : {}),
      updated_at: new Date().toISOString(),
      updated_by: patch.updated_by ?? null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update combo: ${error?.message ?? "unknown"}`);
  return data as DirectCombo;
}

/** Atomically replace a combo's components (add/remove/reorder). */
export async function setDirectComboComponents(
  id: string,
  components: ComboComponentInput[],
): Promise<void> {
  validateComponents(components);
  const supabase = createSupabaseServiceClient();
  const { data: combo } = await supabase
    .from("direct_combos")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  await validateStructuredMenuItems(components, (combo?.status ?? "active") === "active");
  const { error } = await supabase.rpc("replace_direct_combo_components", {
    p_combo_id: id,
    p_components: components.map((c, i) => ({ ...c, sort_order: c.sort_order ?? i })),
  });
  if (error) throw new Error(`Failed to update combo components: ${error.message}`);
}

/** Archive rather than hard-delete (order snapshots may reference the combo). */
export async function archiveDirectCombo(id: string): Promise<DirectCombo> {
  return updateDirectCombo(id, { status: "archived" });
}
