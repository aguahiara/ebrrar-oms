/**
 * Kitchen Production Summary — database plumbing (Phase 1).
 *
 * Fetches everything computeKitchenSummary (lib/kitchen-calculation.ts pure
 * core) needs for a service day, and persists assumption rows when a
 * production run is saved.
 *
 * Mirrors lib/production-quantities.ts conventions: anon singleton client,
 * release-gated customer list, deleted lines excluded.
 */

import { supabase } from "@/lib/supabase";
import { fetchActivePortionProfile } from "@/lib/portion-profiles";
import { fetchMealCategoryMappings } from "@/lib/meal-mappings";
import { fetchMealCategories } from "@/lib/meal-categories";
import {
  computeKitchenSummary,
  type CalcCustomer,
  type CalcOrderLine,
} from "@/lib/kitchen-calculation";
import type {
  CalculationAssumption,
  KitchenProductionSummary,
  MealCategoryMapping,
  OrderProteinLine,
  PortionProteinRule,
} from "@/lib/kitchen-types";

// ─── Fetch helpers ────────────────────────────────────────────────────────────

type CustomerRef = { customer_id: string; customer_name: string };

/** Customers whose dashboard is released for the day (excludes revoked). */
async function fetchReleasedCustomers(serviceDay: string): Promise<CustomerRef[]> {
  const { data, error } = await supabase
    .from("dashboard_release")
    .select("customer_id, customer:customer_id(display_name)")
    .eq("service_day", serviceDay)
    .is("revoked_at", null);

  if (error) throw new Error(`Failed to load releases: ${error.message}`);

  return (data ?? []).map((row) => {
    const customer = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    return {
      customer_id: row.customer_id as string,
      customer_name:
        customer && typeof customer === "object" && "display_name" in customer
          ? String(customer.display_name)
          : "Unknown",
    };
  });
}

/** All customers with order lines on the day (release not required). */
async function fetchCustomersWithOrders(serviceDay: string): Promise<CustomerRef[]> {
  const { data, error } = await supabase
    .from("order_line")
    .select("customer_id, customer:customer_id(display_name)")
    .eq("service_day", serviceDay)
    .is("deleted_at", null);

  if (error) throw new Error(`Failed to load order customers: ${error.message}`);

  const seen = new Map<string, CustomerRef>();
  for (const row of data ?? []) {
    if (!row.customer_id || seen.has(row.customer_id as string)) continue;
    const customer = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    seen.set(row.customer_id as string, {
      customer_id: row.customer_id as string,
      customer_name:
        customer && typeof customer === "object" && "display_name" in customer
          ? String(customer.display_name)
          : "Unknown",
    });
  }
  return [...seen.values()];
}

async function fetchOrderLines(
  customerId: string,
  serviceDay: string,
): Promise<CalcOrderLine[]> {
  const { data, error } = await supabase
    .from("order_line")
    .select(
      "id, meal_name_raw, quantity, employee_ref, protein_raw, protein_name, swallow_name, side_name, menu_item:menu_item_id(canonical_name)",
    )
    .eq("customer_id", customerId)
    .eq("service_day", serviceDay)
    .is("deleted_at", null);

  if (error) throw new Error(`Failed to load order lines: ${error.message}`);

  const lines: CalcOrderLine[] = (data ?? []).map((row) => {
    const mi = Array.isArray(row.menu_item) ? row.menu_item[0] : row.menu_item;
    return {
      id: row.id as string,
      meal_name:
        mi && typeof mi === "object" && "canonical_name" in mi && mi.canonical_name
          ? String(mi.canonical_name)
          : null,
      meal_name_raw: (row.meal_name_raw as string | null) ?? null,
      swallow_name: (row.swallow_name as string | null) ?? null,
      side_name: (row.side_name as string | null) ?? null,
      protein_text:
        (row.protein_raw as string | null) ?? (row.protein_name as string | null) ?? null,
      quantity: Math.max(1, Number(row.quantity) || 1),
      employee_ref: (row.employee_ref as string | null) ?? null,
      protein_lines: [],
    };
  });

  // Attach explicit protein rows (chunked to keep the .in() list bounded).
  const ids = lines.map((l) => l.id);
  const byLine = new Map<string, OrderProteinLine[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: proteinRows, error: proteinErr } = await supabase
      .from("order_protein_lines")
      .select("*")
      .in("order_line_id", chunk);
    if (proteinErr) throw new Error(`Failed to load protein lines: ${proteinErr.message}`);
    for (const row of (proteinRows ?? []) as OrderProteinLine[]) {
      const list = byLine.get(row.order_line_id) ?? [];
      list.push(row);
      byLine.set(row.order_line_id, list);
    }
  }
  for (const line of lines) {
    line.protein_lines = byLine.get(line.id) ?? [];
  }

  return lines;
}

/** Per-day protein vocabulary across menu versions (for text parsing). */
async function fetchProteinVocab(serviceDay: string): Promise<string[]> {
  // day_of_week on protein_option is 'Mon'..'Fri'; derive from the date.
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
    new Date(`${serviceDay}T00:00:00Z`).getUTCDay()
  ];
  const { data, error } = await supabase
    .from("protein_option")
    .select("name")
    .eq("day_of_week", dow);

  if (error) throw new Error(`Failed to load protein vocabulary: ${error.message}`);
  return [...new Set((data ?? []).map((r) => String(r.name)))];
}

// ─── Orchestration ────────────────────────────────────────────────────────────

export type GenerateKitchenSummaryOptions = {
  /** Restrict to one customer. */
  customerId?: string;
  /**
   * When true (default), only customers with an active dashboard release are
   * included — matching the existing Kitchen Quantities report. When false,
   * all customers with orders are included (preview mode).
   */
  releasedOnly?: boolean;
};

export async function generateKitchenSummary(
  serviceDay: string,
  options: GenerateKitchenSummaryOptions = {},
): Promise<KitchenProductionSummary> {
  const releasedOnly = options.releasedOnly ?? true;

  let customerRefs = releasedOnly
    ? await fetchReleasedCustomers(serviceDay)
    : await fetchCustomersWithOrders(serviceDay);

  if (options.customerId) {
    customerRefs = customerRefs.filter((c) => c.customer_id === options.customerId);
  }

  const [mappings, categories, proteinVocab] = await Promise.all([
    fetchMealCategoryMappings(),
    fetchMealCategories(),
    fetchProteinVocab(serviceDay),
  ]);

  const customers: CalcCustomer[] = [];
  for (const ref of customerRefs) {
    const lines = await fetchOrderLines(ref.customer_id, serviceDay);
    if (lines.length === 0) continue;

    const profile = await fetchActivePortionProfile(ref.customer_id, serviceDay);
    const proteinRules = profile?.protein_rules ?? [];

    customers.push({
      customer_id: ref.customer_id,
      customer_name: ref.customer_name,
      has_active_profile: profile !== null,
      meal_portions: (profile?.components ?? []).map((c) => ({
        meal_category: c.meal_category,
        quantity: c.quantity,
        unit: c.unit,
      })),
      protein_rules: proteinRules,
      lines,
    });
  }

  return computeKitchenSummary({
    service_day: serviceDay,
    customers,
    mappings,
    categories,
    protein_vocab: proteinVocab,
  });
}

// ─── Assumption reporting ─────────────────────────────────────────────────────

export type StoredAssumption = CalculationAssumption & {
  id: string;
  created_at: string;
};

/**
 * Reads persisted Exception / Assumption rows for a service day (written by
 * saveKitchenAssumptions when a Kitchen Production Summary is generated).
 */
export async function fetchKitchenAssumptions(filters: {
  serviceDay: string;
  customerId?: string;
  severity?: string;
}): Promise<StoredAssumption[]> {
  let query = supabase
    .from("kitchen_calculation_assumptions")
    .select("*, customer:customer_id(display_name)")
    .eq("service_day", filters.serviceDay)
    .order("severity")
    .order("created_at");

  if (filters.customerId) query = query.eq("customer_id", filters.customerId);
  if (filters.severity) query = query.eq("severity", filters.severity);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load assumptions: ${error.message}`);

  return (data ?? []).map((row) => {
    const customer = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    return {
      ...row,
      customer_name:
        customer && typeof customer === "object" && "display_name" in customer
          ? String(customer.display_name)
          : undefined,
    } as StoredAssumption;
  });
}

// ─── Assumption persistence ───────────────────────────────────────────────────

/**
 * Persist the report's assumptions, linked to a saved production run when
 * given. Clears previous rows for the same run / service-day scope first so
 * re-saving does not duplicate — including when the new run has zero
 * assumptions (stale rows from an earlier run must not linger).
 */
export async function saveKitchenAssumptions(
  serviceDay: string,
  assumptions: CalculationAssumption[],
  productionQuantityRunId: string | null = null,
): Promise<number> {
  // Replace-by-scope: previous transient rows for the day (run id null) or
  // rows for this specific run.
  const del = supabase.from("kitchen_calculation_assumptions").delete();
  const { error: delErr } = productionQuantityRunId
    ? await del.eq("production_quantity_run_id", productionQuantityRunId)
    : await del.eq("service_day", serviceDay).is("production_quantity_run_id", null);
  if (delErr) throw new Error(`Failed to clear previous assumptions: ${delErr.message}`);

  if (assumptions.length === 0) return 0;

  const rows = assumptions.map((a) => ({
    production_quantity_run_id: productionQuantityRunId,
    service_day: a.service_day,
    customer_id: a.customer_id,
    order_line_id: a.order_line_id,
    order_ref: a.order_ref,
    meal_name: a.meal_name,
    issue: a.issue,
    system_action: a.system_action,
    severity: a.severity,
  }));

  const { error } = await supabase.from("kitchen_calculation_assumptions").insert(rows);
  if (error) throw new Error(`Failed to save assumptions: ${error.message}`);

  return rows.length;
}
