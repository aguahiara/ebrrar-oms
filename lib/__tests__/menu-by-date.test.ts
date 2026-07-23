import { describe, expect, it } from "vitest";
import { resolveServiceWeek } from "../menu-by-date";

// Reference weekdays (local calendar):
//   2026-07-20 Mon, 2026-07-22 Wed, 2026-07-24 Fri,
//   2026-07-25 Sat, 2026-07-26 Sun, 2026-07-27 Mon (next week).

describe("resolveServiceWeek", () => {
  it("resolves a Monday to its own week", () => {
    expect(resolveServiceWeek("2026-07-20")).toEqual({
      ok: true,
      serviceWeekStart: "2026-07-20",
      dayOfWeek: "Mon",
    });
  });

  it("resolves a mid-week day back to the week's Monday", () => {
    expect(resolveServiceWeek("2026-07-22")).toEqual({
      ok: true,
      serviceWeekStart: "2026-07-20",
      dayOfWeek: "Wed",
    });
  });

  it("resolves Friday to the same week's Monday", () => {
    expect(resolveServiceWeek("2026-07-24")).toEqual({
      ok: true,
      serviceWeekStart: "2026-07-20",
      dayOfWeek: "Fri",
    });
  });

  it("resolves the next Monday to the next week (never the previous week)", () => {
    expect(resolveServiceWeek("2026-07-27")).toEqual({
      ok: true,
      serviceWeekStart: "2026-07-27",
      dayOfWeek: "Mon",
    });
  });

  it("rejects Saturday and Sunday as unsupported days", () => {
    expect(resolveServiceWeek("2026-07-25")).toEqual({ ok: false, reason: "unsupported_day" });
    expect(resolveServiceWeek("2026-07-26")).toEqual({ ok: false, reason: "unsupported_day" });
  });

  it("rejects malformed dates", () => {
    expect(resolveServiceWeek("2026/07/20")).toEqual({ ok: false, reason: "invalid_date" });
    expect(resolveServiceWeek("not-a-date")).toEqual({ ok: false, reason: "invalid_date" });
  });
});
