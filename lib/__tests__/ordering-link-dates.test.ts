import { describe, expect, it } from "vitest";
import { enumerateServiceDates } from "../ordering-link-dates";

// Reference weekdays: 2026-07-20 Mon … 2026-07-24 Fri, 25 Sat, 26 Sun, 27 Mon.

describe("enumerateServiceDates — exact-week mapping, no fallback", () => {
  it("maps a single Mon–Fri week to one service week", () => {
    const r = enumerateServiceDates("2026-07-20", "2026-07-24");
    expect(r.dates).toHaveLength(5);
    expect(r.weeks).toEqual(["2026-07-20"]);
    expect(r.skippedWeekends).toEqual([]);
    expect(r.dates.every((d) => d.serviceWeekStart === "2026-07-20")).toBe(true);
  });

  it("skips weekends and maps each date to its OWN week (no cross-week fallback)", () => {
    const r = enumerateServiceDates("2026-07-24", "2026-07-27");
    // Fri 24 (week 20) + Mon 27 (week 27); Sat/Sun skipped.
    expect(r.dates.map((d) => d.date)).toEqual(["2026-07-24", "2026-07-27"]);
    expect(r.skippedWeekends).toEqual(["2026-07-25", "2026-07-26"]);
    expect(r.weeks).toEqual(["2026-07-20", "2026-07-27"]);
    // Fri 24 must resolve to its own week 20, never fall back to week 27.
    expect(r.dates.find((d) => d.date === "2026-07-24")?.serviceWeekStart).toBe("2026-07-20");
    expect(r.dates.find((d) => d.date === "2026-07-27")?.serviceWeekStart).toBe("2026-07-27");
  });

  it("returns empty for an inverted or invalid range", () => {
    expect(enumerateServiceDates("2026-07-24", "2026-07-20").dates).toHaveLength(0);
    expect(enumerateServiceDates("bad", "2026-07-20").dates).toHaveLength(0);
  });

  it("a weekend-only range yields no orderable dates", () => {
    const r = enumerateServiceDates("2026-07-25", "2026-07-26");
    expect(r.dates).toHaveLength(0);
    expect(r.weeks).toHaveLength(0);
  });
});
