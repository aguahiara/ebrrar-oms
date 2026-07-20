/**
 * Packing / Customer Manifest (Phase 1 portioning module).
 *
 * Builds the packing list for a service day: one row per order line, arranged
 * by customer → employee name, with protein choices in separate columns
 * (Protein 1/2/3). Manual orders keep their EXTRA-n / SPECIAL-n names.
 */

import { supabase } from "@/lib/supabase";
import { fetchActivePortionProfile } from "@/lib/portion-profiles";
import {
  proteinDisplayLabel,
  resolveProteinText,
  toProteinColumns,
} from "@/lib/protein-rules";
import type {
  ManifestRow,
  OrderProteinLine,
  PortionProteinRule,
} from "@/lib/kitchen-types";

type ManifestResult = {
  service_day: string;
  rows: ManifestRow[];
};

/** order_line.order_source → manifest Source label. */
function sourceLabel(orderSource: string | null): ManifestRow["source"] {
  if (orderSource === "special_order") return "Special";
  if (orderSource?.startsWith("manual_")) return "Manual";
  return "Uploaded"; // null / legacy = bulk upload
}

export async function fetchPackingManifest(
  serviceDay: string,
  customerId?: string,
): Promise<ManifestResult> {
  let query = supabase
    .from("order_line")
    .select(
      "id, customer_id, employee_ref, meal_name_raw, quantity, order_source, side_name, line_notes, location_name, department, protein_raw, protein_name, swallow_name, customer:customer_id(display_name), menu_item:menu_item_id(canonical_name)",
    )
    .eq("service_day", serviceDay)
    .is("deleted_at", null);

  if (customerId) query = query.eq("customer_id", customerId);

  const { data, error } = await query;
  if (error) throw new Error(`Failed to load manifest lines: ${error.message}`);

  const lines = data ?? [];

  // Explicit protein rows (chunked lookups).
  const ids = lines.map((l) => l.id as string);
  const proteinByLine = new Map<string, OrderProteinLine[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: proteinRows, error: proteinErr } = await supabase
      .from("order_protein_lines")
      .select("*")
      .in("order_line_id", chunk);
    if (proteinErr) throw new Error(`Failed to load protein lines: ${proteinErr.message}`);
    for (const row of (proteinRows ?? []) as OrderProteinLine[]) {
      const list = proteinByLine.get(row.order_line_id) ?? [];
      list.push(row);
      proteinByLine.set(row.order_line_id, list);
    }
  }

  // Protein rules per customer in scope (for default cut/size/type labels).
  const customerIds = [...new Set(lines.map((l) => l.customer_id as string).filter(Boolean))];
  const rulesByCustomer = new Map<string, PortionProteinRule[]>();
  for (const cid of customerIds) {
    const profile = await fetchActivePortionProfile(cid, serviceDay);
    rulesByCustomer.set(cid, profile?.protein_rules ?? []);
  }

  type Unsorted = Omit<ManifestRow, "serial">;
  const unsorted: Unsorted[] = lines.map((row) => {
    const customer = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    const mi = Array.isArray(row.menu_item) ? row.menu_item[0] : row.menu_item;
    const customerName =
      customer && typeof customer === "object" && "display_name" in customer
        ? String(customer.display_name)
        : "Unknown";
    const meal =
      mi && typeof mi === "object" && "canonical_name" in mi && mi.canonical_name
        ? String(mi.canonical_name)
        : ((row.meal_name_raw as string | null) ?? "(unknown meal)");

    // Protein labels: explicit rows win; otherwise parse the flat text with
    // the customer's defaults so cuts/sizes/types appear on the manifest.
    const explicit = proteinByLine.get(row.id as string) ?? [];
    let labels: string[];
    if (explicit.length > 0) {
      labels = explicit.map((p) =>
        proteinDisplayLabel({
          protein_type: p.protein_type,
          quantity: p.quantity,
          cut: p.cut,
          size: p.size,
          subtype: p.subtype,
        }),
      );
    } else {
      const proteinText =
        (row.protein_raw as string | null) ?? (row.protein_name as string | null);
      const { lines: resolved } = resolveProteinText(
        proteinText,
        rulesByCustomer.get(row.customer_id as string) ?? [],
      );
      labels = resolved.map((p) =>
        proteinDisplayLabel({
          protein_type: p.proteinType,
          quantity: p.quantity,
          cut: p.cut,
          size: p.size,
          subtype: p.subtype,
        }),
      );
    }

    // A meal with swallow shows it as part of the meal ("Egusi Soup + Eba").
    const swallow = row.swallow_name as string | null;
    const mealWithSwallow =
      swallow && swallow.toLowerCase() !== "not selected" ? `${meal} + ${swallow}` : meal;

    const qty = Math.max(1, Number(row.quantity) || 1);
    return {
      name: (row.employee_ref as string | null) ?? "—",
      customer_name: customerName,
      location: (row.location_name as string | null) ?? null,
      department: (row.department as string | null) ?? null,
      meal: qty > 1 ? `${mealWithSwallow} ×${qty}` : mealWithSwallow,
      ...toProteinColumns(labels),
      side: (row.side_name as string | null) ?? null,
      notes: (row.line_notes as string | null) ?? null,
      source: sourceLabel(row.order_source as string | null),
    };
  });

  unsorted.sort(
    (a, b) =>
      a.customer_name.localeCompare(b.customer_name) || a.name.localeCompare(b.name),
  );

  return {
    service_day: serviceDay,
    rows: unsorted.map((r, i) => ({ ...r, serial: i + 1 })),
  };
}
