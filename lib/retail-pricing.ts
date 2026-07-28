// Retail price list + retail price administration service (Activity 5).
// Server-only: the direct-ordering tables are service-role-only RLS, so all
// access goes through createSupabaseServiceClient(). Retail pricing is isolated
// from corporate menu/order pricing — it lives entirely in these tables.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { RetailPrice, RetailPriceList, SourceKind } from "@/lib/direct-order-types";
import {
  assertSingleActiveDefault,
  firstFailure,
  validateEffectiveDateRange,
  validateName,
  validatePositivePrice,
  type ValidationResult,
} from "@/lib/direct-config-validation";

function ensure(result: ValidationResult) {
  if (!result.ok) throw new Error(result.error);
}

// ─── Price lists ──────────────────────────────────────────────────────────────

export type CreatePriceListInput = {
  name: string;
  currency?: string;
  effective_from: string;
  effective_to?: string | null;
  is_default?: boolean;
  status?: "draft" | "active" | "superseded";
  notes?: string | null;
  applicable_menu_version_id?: string | null;
  created_by?: string | null;
};

export async function fetchRetailPriceLists(): Promise<RetailPriceList[]> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("retail_price_lists")
    .select("*")
    .order("is_default", { ascending: false })
    .order("effective_from", { ascending: false });
  if (error) throw new Error(`Failed to load price lists: ${error.message}`);
  return (data ?? []) as RetailPriceList[];
}

export async function createRetailPriceList(input: CreatePriceListInput): Promise<RetailPriceList> {
  ensure(
    firstFailure(
      validateName(input.name, "Price list name"),
      validateEffectiveDateRange(input.effective_from, input.effective_to ?? null),
    ),
  );
  const status = input.status ?? "draft";
  const is_default = input.is_default ?? false;

  const supabase = createSupabaseServiceClient();
  if (is_default && status === "active") {
    const existing = await fetchRetailPriceLists();
    ensure(assertSingleActiveDefault(existing, { is_default, status }));
  }

  const { data, error } = await supabase
    .from("retail_price_lists")
    .insert({
      name: input.name.trim(),
      currency: input.currency?.trim() || "NGN",
      effective_from: input.effective_from,
      effective_to: input.effective_to || null,
      is_default,
      status,
      notes: input.notes ?? null,
      applicable_menu_version_id: input.applicable_menu_version_id ?? null,
      created_by: input.created_by ?? null,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to create price list: ${error?.message ?? "unknown"}`);
  return data as RetailPriceList;
}

export type UpdatePriceListInput = Partial<
  Pick<
    CreatePriceListInput,
    "name" | "currency" | "effective_from" | "effective_to" | "is_default" | "status" | "notes"
  >
> & { updated_by?: string | null };

export async function updateRetailPriceList(
  id: string,
  patch: UpdatePriceListInput,
): Promise<RetailPriceList> {
  const supabase = createSupabaseServiceClient();
  const { data: current, error: curErr } = await supabase
    .from("retail_price_lists")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (curErr) throw new Error(`Failed to load price list: ${curErr.message}`);
  if (!current) throw new Error("Price list not found.");

  const next = { ...(current as RetailPriceList), ...patch };
  if (patch.name !== undefined) ensure(validateName(patch.name, "Price list name"));
  ensure(validateEffectiveDateRange(next.effective_from, next.effective_to ?? null));

  if (next.is_default && next.status === "active") {
    const existing = await fetchRetailPriceLists();
    ensure(assertSingleActiveDefault(existing, { id, is_default: true, status: "active" }));
  }

  const { data, error } = await supabase
    .from("retail_price_lists")
    .update({
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency?.trim() || "NGN" } : {}),
      ...(patch.effective_from !== undefined ? { effective_from: patch.effective_from } : {}),
      ...(patch.effective_to !== undefined ? { effective_to: patch.effective_to || null } : {}),
      ...(patch.is_default !== undefined ? { is_default: patch.is_default } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      updated_at: new Date().toISOString(),
      updated_by: patch.updated_by ?? null,
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update price list: ${error?.message ?? "unknown"}`);
  return data as RetailPriceList;
}

// ─── Retail prices ────────────────────────────────────────────────────────────

export type AddRetailPriceInput = {
  retail_price_list_id: string;
  priceable_type: SourceKind;
  menu_item_id?: string | null;
  menu_component_id?: string | null;
  protein_name?: string | null;
  swallow_name?: string | null;
  unit_price: number;
  currency?: string;
  is_available_for_direct?: boolean;
};

function validatePriceableRef(input: AddRetailPriceInput): ValidationResult {
  switch (input.priceable_type) {
    case "menu_item":
      return input.menu_item_id ? { ok: true } : { ok: false, error: "A menu item is required." };
    case "menu_component":
      return input.menu_component_id
        ? { ok: true }
        : { ok: false, error: "A menu component is required." };
    case "protein":
      return input.protein_name?.trim()
        ? { ok: true }
        : { ok: false, error: "A protein name is required." };
    case "swallow":
      return input.swallow_name?.trim()
        ? { ok: true }
        : { ok: false, error: "A swallow name is required." };
    default:
      return { ok: false, error: "Invalid priceable type." };
  }
}

export async function fetchRetailPrices(listId: string): Promise<RetailPrice[]> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("retail_prices")
    .select("*")
    .eq("retail_price_list_id", listId)
    .order("priceable_type");
  if (error) throw new Error(`Failed to load retail prices: ${error.message}`);
  return (data ?? []) as RetailPrice[];
}

export async function addRetailPrice(input: AddRetailPriceInput): Promise<RetailPrice> {
  ensure(firstFailure(validatePositivePrice(input.unit_price), validatePriceableRef(input)));
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("retail_prices")
    .insert({
      retail_price_list_id: input.retail_price_list_id,
      priceable_type: input.priceable_type,
      menu_item_id: input.menu_item_id ?? null,
      menu_component_id: input.menu_component_id ?? null,
      protein_name: input.protein_name ?? null,
      swallow_name: input.swallow_name ?? null,
      unit_price: input.unit_price,
      currency: input.currency?.trim() || "NGN",
      is_available_for_direct: input.is_available_for_direct ?? true,
    })
    .select("*")
    .single();
  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error("A price for this item already exists in the selected list.");
    }
    throw new Error(`Failed to add retail price: ${error?.message ?? "unknown"}`);
  }
  return data as RetailPrice;
}

export async function updateRetailPrice(
  id: string,
  patch: { unit_price?: number; is_available_for_direct?: boolean; currency?: string },
): Promise<RetailPrice> {
  if (patch.unit_price !== undefined) ensure(validatePositivePrice(patch.unit_price));
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("retail_prices")
    .update({
      ...(patch.unit_price !== undefined ? { unit_price: patch.unit_price } : {}),
      ...(patch.is_available_for_direct !== undefined
        ? { is_available_for_direct: patch.is_available_for_direct }
        : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency?.trim() || "NGN" } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update retail price: ${error?.message ?? "unknown"}`);
  return data as RetailPrice;
}

/** Deactivate = make unavailable for direct ordering (soft; never hard-delete). */
export async function deactivateRetailPrice(id: string): Promise<RetailPrice> {
  return updateRetailPrice(id, { is_available_for_direct: false });
}
