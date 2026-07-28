import { describe, expect, it } from "vitest";
import {
  evaluateOrderingLinkReadiness,
  type ReadinessInput,
} from "../ordering-link-readiness";

function base(overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    menuResolvesForAllDates: true,
    datesWithoutMenu: [],
    activeDefaultPriceListExists: true,
    allSelectedItemsPriced: true,
    unpricedItems: [],
    allComboComponentsActive: true,
    inactiveComboComponents: [],
    deliveryConfigValid: true,
    cutoffValid: true,
    portionProfileStatus: "Active",
    unmappedComponents: [],
    ...overrides,
  };
}

describe("ordering-link readiness", () => {
  it("a fully-configured link with an Active profile can activate and is production-ready", () => {
    const r = evaluateOrderingLinkReadiness(base());
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(true);
    expect(r.failures).toHaveLength(0);
  });

  it("blocks activation when the menu does not resolve (missing published week)", () => {
    const r = evaluateOrderingLinkReadiness(base({ menuResolvesForAllDates: false, datesWithoutMenu: ["2026-08-01"] }));
    expect(r.canActivate).toBe(false);
    expect(r.checks.find((c) => c.key === "menu")?.status).toBe("fail");
  });

  it("blocks activation when no active default price list exists", () => {
    expect(evaluateOrderingLinkReadiness(base({ activeDefaultPriceListExists: false })).canActivate).toBe(false);
  });

  it("blocks activation when items are unpriced or combo components are inactive", () => {
    expect(evaluateOrderingLinkReadiness(base({ allSelectedItemsPriced: false, unpricedItems: ["Water"] })).canActivate).toBe(false);
    expect(evaluateOrderingLinkReadiness(base({ allComboComponentsActive: false, inactiveComboComponents: ["Dodo"] })).canActivate).toBe(false);
  });

  it("a Draft portion profile warns but does NOT block activation, and is not production-ready", () => {
    const r = evaluateOrderingLinkReadiness(base({ portionProfileStatus: "Draft" }));
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(false);
    expect(r.checks.find((c) => c.key === "portion_profile")?.status).toBe("warn");
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it("unmapped production-counted components warn and block production-ready but not activation", () => {
    const r = evaluateOrderingLinkReadiness(base({ unmappedComponents: ["Peppered Snail"] }));
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(false);
    expect(r.checks.find((c) => c.key === "unmapped_components")?.status).toBe("warn");
  });
});
