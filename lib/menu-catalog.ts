// Read-only menu catalogue for the Direct Customer Ordering admin (Activity 5A).
// Lists published GLOBAL menu weeks and their items so administrators can pick an
// exact menu_item to price or to reference from a combo. Reads the existing menu
// tables through the anon singleton (as avon-menu.ts / menu-by-date.ts do) — the
// service role has no grant on the corporate menu tables. Never falls back to a
// different week.

import { supabase } from "@/lib/supabase";

export type PublishedMenuWeek = {
  menu_version_id: string;
  service_week_start: string;
  status: string;
  source_filename: string | null;
};

export type MenuCatalogItem = {
  id: string;
  menu_version_id: string;
  service_week_start: string;
  day_of_week: string;
  canonical_name: string;
  category: string | null;
  option_label: string | null;
  status: string;
};

/** Published global (customer_id IS NULL) menu versions, newest week first. */
export async function fetchPublishedGlobalMenuWeeks(): Promise<PublishedMenuWeek[]> {
  const { data, error } = await supabase
    .from("menu_version")
    .select("id, service_week_start, status, source_filename")
    .is("customer_id", null)
    .eq("status", "Published")
    .order("service_week_start", { ascending: false });
  if (error) throw new Error(`Failed to load menu weeks: ${error.message}`);
  return (data ?? []).map((v) => ({
    menu_version_id: v.id as string,
    service_week_start: v.service_week_start as string,
    status: v.status as string,
    source_filename: (v.source_filename as string | null) ?? null,
  }));
}

/** Menu items for one published global version (the exact week — no fallback). */
export async function fetchMenuItemsForVersion(menuVersionId: string): Promise<MenuCatalogItem[]> {
  const { data: version, error: vErr } = await supabase
    .from("menu_version")
    .select("id, service_week_start, status, customer_id")
    .eq("id", menuVersionId)
    .maybeSingle();
  if (vErr) throw new Error(`Failed to load menu version: ${vErr.message}`);
  // Only published global versions are offered for direct pricing/combos.
  if (!version || version.customer_id !== null || version.status !== "Published") {
    return [];
  }

  const { data, error } = await supabase
    .from("menu_item")
    .select("id, menu_version_id, day_of_week, canonical_name, category, option_label")
    .eq("menu_version_id", menuVersionId)
    .order("day_of_week")
    .order("option_label");
  if (error) throw new Error(`Failed to load menu items: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    menu_version_id: r.menu_version_id as string,
    service_week_start: version.service_week_start as string,
    day_of_week: r.day_of_week as string,
    canonical_name: r.canonical_name as string,
    category: (r.category as string | null) ?? null,
    option_label: (r.option_label as string | null) ?? null,
    status: "Published",
  }));
}

export type MenuItemCheck = {
  ok: boolean;
  serviceWeekStart?: string;
  menuVersionId?: string;
  error?: string;
};

/**
 * Confirm a menu_item belongs to a published GLOBAL menu version. Used by retail
 * pricing and combo editing so only real, published items are referenced.
 */
export async function assertMenuItemPublishedGlobal(menuItemId: string): Promise<MenuItemCheck> {
  const { data, error } = await supabase
    .from("menu_item")
    .select("id, menu_version_id, menu_version:menu_version_id ( customer_id, status, service_week_start )")
    .eq("id", menuItemId)
    .maybeSingle();
  if (error) return { ok: false, error: `Failed to verify menu item: ${error.message}` };
  if (!data) return { ok: false, error: "Menu item not found." };

  const mv = Array.isArray(data.menu_version) ? data.menu_version[0] : data.menu_version;
  if (!mv || typeof mv !== "object") return { ok: false, error: "Menu item has no menu version." };
  const customerId = (mv as { customer_id: string | null }).customer_id;
  const status = (mv as { status: string }).status;
  const week = (mv as { service_week_start: string }).service_week_start;
  if (customerId !== null) return { ok: false, error: "Menu item is not part of a global menu." };
  if (status !== "Published") return { ok: false, error: "Menu item's menu is not published." };
  return { ok: true, serviceWeekStart: week, menuVersionId: data.menu_version_id as string };
}

/** Menu items available for a list of service-week Mondays (published global). */
export async function fetchMenuItemsForWeeks(
  weeks: string[],
): Promise<Array<{ id: string; canonical_name: string }>> {
  if (weeks.length === 0) return [];
  const { data: versions, error: vErr } = await supabase
    .from("menu_version")
    .select("id")
    .is("customer_id", null)
    .eq("status", "Published")
    .in("service_week_start", weeks);
  if (vErr) throw new Error(`Failed to load menu versions: ${vErr.message}`);
  const versionIds = (versions ?? []).map((v) => v.id as string);
  if (versionIds.length === 0) return [];

  const { data: items, error } = await supabase
    .from("menu_item")
    .select("id, canonical_name")
    .in("menu_version_id", versionIds);
  if (error) throw new Error(`Failed to load menu items: ${error.message}`);
  return (items ?? []).map((i) => ({ id: i.id as string, canonical_name: i.canonical_name as string }));
}

/** The set of menu_item ids available for a given list of service-week Mondays. */
export async function fetchMenuItemIdsForWeeks(weeks: string[]): Promise<Set<string>> {
  const items = await fetchMenuItemsForWeeks(weeks);
  return new Set(items.map((i) => i.id));
}
