// Pure service-date enumeration for ordering links. Expands a date range into
// the orderable weekday dates and their EXACT service weeks (Monday). Weekends
// are skipped (no Mon–Fri menu). There is no fallback to another week — each
// date maps only to its own week's published global menu.

import { addCalendarDays, isCalendarDate } from "./calendar-date";
import { resolveServiceWeek } from "./menu-by-date";
import type { DayOfWeek } from "./order-types";

export type ServiceDate = {
  date: string;
  serviceWeekStart: string;
  dayOfWeek: DayOfWeek;
};

export type ServiceDateEnumeration = {
  /** Orderable weekday dates within the range, each with its exact week. */
  dates: ServiceDate[];
  /** Distinct service-week Mondays covered (no cross-week fallback). */
  weeks: string[];
  /** Dates skipped because they are weekends (unsupported days). */
  skippedWeekends: string[];
};

/**
 * Enumerate orderable service dates in [from, to] inclusive.
 * Returns an empty result if the range is invalid or inverted.
 */
export function enumerateServiceDates(from: string, to: string): ServiceDateEnumeration {
  const empty: ServiceDateEnumeration = { dates: [], weeks: [], skippedWeekends: [] };
  if (!isCalendarDate(from) || !isCalendarDate(to) || to < from) return empty;

  const dates: ServiceDate[] = [];
  const skippedWeekends: string[] = [];
  const weekSet = new Set<string>();

  let cursor = from;
  // Bound the loop defensively (a range longer than ~2 years is rejected).
  let guard = 0;
  while (cursor <= to && guard < 800) {
    const resolved = resolveServiceWeek(cursor);
    if (resolved.ok) {
      dates.push({
        date: cursor,
        serviceWeekStart: resolved.serviceWeekStart,
        dayOfWeek: resolved.dayOfWeek,
      });
      weekSet.add(resolved.serviceWeekStart);
    } else if (resolved.reason === "unsupported_day") {
      skippedWeekends.push(cursor);
    }
    cursor = addCalendarDays(cursor, 1);
    guard += 1;
  }

  return { dates, weeks: [...weekSet].sort(), skippedWeekends };
}
