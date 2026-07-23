// Menu resolution by calendar date for Direct Customer Ordering.
//
// The customer selects a calendar date. The menu is resolved as:
//   1. Compute the Monday of that service week.
//   2. Determine the day of week (Mon–Fri only; weekends are unsupported).
//   3. Find the PUBLISHED GLOBAL (customer_id IS NULL) menu version for that
//      EXACT week — never fall back to another week.
//   4. Return that day's menu items + protein/swallow vocab, or a no-menu result.
//
// The date-resolution logic is pure and unit tested. The database lookup lives
// in an async function that imports the Supabase client lazily, so importing this
// module (e.g. from tests) never pulls in the DB layer.

import { formatCalendarDate, parseCalendarDate, isCalendarDate } from "./calendar-date";
import type { DayOfWeek } from "./order-types";

const WEEKDAY_NAMES: Record<number, DayOfWeek | null> = {
  0: null, // Sun
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: null, // Sat
};

// ─── Pure date resolution ─────────────────────────────────────────────────────

export type ServiceWeekResolution =
  | { ok: true; serviceWeekStart: string; dayOfWeek: DayOfWeek }
  | { ok: false; reason: "invalid_date" | "unsupported_day" };

/**
 * Resolve a calendar date to its service week (Monday) and day-of-week.
 * Rejects non-dates and weekends (the menu only defines Mon–Fri).
 */
export function resolveServiceWeek(dateStr: string): ServiceWeekResolution {
  if (!isCalendarDate(dateStr)) {
    return { ok: false, reason: "invalid_date" };
  }
  const { year, month, day } = parseCalendarDate(dateStr);
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime())) {
    return { ok: false, reason: "invalid_date" };
  }

  const dow = date.getDay(); // 0=Sun … 6=Sat
  const dayName = WEEKDAY_NAMES[dow];
  if (!dayName) {
    return { ok: false, reason: "unsupported_day" };
  }

  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(year, month - 1, day + mondayOffset);
  const serviceWeekStart = formatCalendarDate(
    monday.getFullYear(),
    monday.getMonth() + 1,
    monday.getDate(),
  );

  return { ok: true, serviceWeekStart, dayOfWeek: dayName };
}

// ─── DB-backed menu fetch ─────────────────────────────────────────────────────

export type MenuByDateItem = {
  id: string;
  canonical_name: string;
  option_label: string | null;
  protein_requirement: "required" | "optional" | "not_required";
};

export type MenuVocabEntry = { name: string };

export type MenuByDateResult =
  | {
      ok: true;
      serviceDay: string;
      serviceWeekStart: string;
      dayOfWeek: DayOfWeek;
      menuVersionId: string;
      items: MenuByDateItem[];
      proteins: MenuVocabEntry[];
      swallows: MenuVocabEntry[];
    }
  | { ok: false; reason: "invalid_date" | "unsupported_day" | "no_menu" };

/**
 * Resolve and load the published global menu for a calendar date.
 * Never falls back to another week: if no published global version exists for
 * the exact service week, returns { ok:false, reason:'no_menu' } so the caller
 * blocks ordering for that date.
 */
export async function fetchPublishedGlobalMenuForDate(
  dateStr: string,
): Promise<MenuByDateResult> {
  const week = resolveServiceWeek(dateStr);
  if (!week.ok) return week;

  // Lazy import keeps this module free of the DB layer at import time.
  const { supabase } = await import("./supabase");

  const { data: version, error: versionError } = await supabase
    .from("menu_version")
    .select("id")
    .is("customer_id", null)
    .eq("status", "Published")
    .eq("service_week_start", week.serviceWeekStart)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (versionError) {
    throw new Error(`Failed to resolve menu for ${dateStr}: ${versionError.message}`);
  }
  if (!version?.id) {
    return { ok: false, reason: "no_menu" };
  }

  const menuVersionId = version.id as string;

  const [itemsRes, proteinsRes, swallowsRes] = await Promise.all([
    supabase
      .from("menu_item")
      .select("id, canonical_name, option_label, protein_requirement")
      .eq("menu_version_id", menuVersionId)
      .eq("day_of_week", week.dayOfWeek),
    supabase
      .from("protein_option")
      .select("name")
      .eq("menu_version_id", menuVersionId)
      .eq("day_of_week", week.dayOfWeek),
    supabase
      .from("swallow_option")
      .select("name")
      .eq("menu_version_id", menuVersionId)
      .eq("day_of_week", week.dayOfWeek),
  ]);

  if (itemsRes.error) throw new Error(`Failed to load menu items: ${itemsRes.error.message}`);
  if (proteinsRes.error) throw new Error(`Failed to load proteins: ${proteinsRes.error.message}`);
  if (swallowsRes.error) throw new Error(`Failed to load swallows: ${swallowsRes.error.message}`);

  return {
    ok: true,
    serviceDay: dateStr,
    serviceWeekStart: week.serviceWeekStart,
    dayOfWeek: week.dayOfWeek,
    menuVersionId,
    items: (itemsRes.data ?? []).map((r) => ({
      id: r.id as string,
      canonical_name: r.canonical_name as string,
      option_label: (r.option_label as string | null) ?? null,
      protein_requirement:
        ((r.protein_requirement as string | null) ?? "required") as
          | "required"
          | "optional"
          | "not_required",
    })),
    proteins: (proteinsRes.data ?? []).map((r) => ({ name: r.name as string })),
    swallows: (swallowsRes.data ?? []).map((r) => ({ name: r.name as string })),
  };
}
