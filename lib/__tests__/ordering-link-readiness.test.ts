import { describe, expect, it } from "vitest";
import {
  evaluateOrderingLinkReadiness,
  type ReadinessInput,
} from "../ordering-link-readiness";

function base(overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    menuResolvesForAllDates: true,
    datesWithoutMenu: [],
    priceListPresent: true,
    priceListActiveAndCurrent: true,
    allMainSoupItemsPriced: true,
    unpricedMenuItems: [],
    allStandaloneComponentsPriced: true,
    unpricedComponents: [],
    allCombosPriced: true,
    unpricedCombos: [],
    allComboComponentsActive: true,
    inactiveComboComponents: [],
    comboItemsAvailableForDates: true,
    comboItemsOutOfRange: [],
    deliveryConfigValid: true,
    cutoffValid: true,
    portionProfileStatus: "Active",
    unmappedComponents: [],
    ...overrides,
  };
}

const check = (r: ReturnType<typeof evaluateOrderingLinkReadiness>, key: string) =>
  r.checks.find((c) => c.key === key)?.status;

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
    expect(check(r, "menu")).toBe("fail");
  });

  it("blocks activation when no price list, or an expired/inactive price list", () => {
    expect(evaluateOrderingLinkReadiness(base({ priceListPresent: false })).canActivate).toBe(false);
    const expired = evaluateOrderingLinkReadiness(base({ priceListActiveAndCurrent: false }));
    expect(expired.canActivate).toBe(false);
    expect(check(expired, "price_list_current")).toBe("fail");
  });

  it("blocks activation when a main meal / soup has no retail price", () => {
    const r = evaluateOrderingLinkReadiness(base({ allMainSoupItemsPriced: false, unpricedMenuItems: ["Jollof Rice"] }));
    expect(r.canActivate).toBe(false);
    expect(check(r, "main_soup_priced")).toBe("fail");
  });

  it("blocks activation when a combo has no valid price", () => {
    const r = evaluateOrderingLinkReadiness(base({ allCombosPriced: false, unpricedCombos: ["Jollof Combo"] }));
    expect(r.canActivate).toBe(false);
    expect(check(r, "combos_priced")).toBe("fail");
  });

  it("blocks activation when a standalone component is unpriced", () => {
    expect(evaluateOrderingLinkReadiness(base({ allStandaloneComponentsPriced: false, unpricedComponents: ["Water"] })).canActivate).toBe(false);
  });

  it("blocks activation when a combo references an inactive component", () => {
    expect(evaluateOrderingLinkReadiness(base({ allComboComponentsActive: false, inactiveComboComponents: ["Dodo"] })).canActivate).toBe(false);
  });

  it("blocks activation when a selected delivery zone is inactive", () => {
    const r = evaluateOrderingLinkReadiness(base({ deliveryConfigValid: false }));
    expect(r.canActivate).toBe(false);
    expect(check(r, "delivery")).toBe("fail");
  });

  it("a Draft portion profile warns but does NOT block activation, and is not production-ready", () => {
    const r = evaluateOrderingLinkReadiness(base({ portionProfileStatus: "Draft" }));
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(false);
    expect(check(r, "portion_profile")).toBe("warn");
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it("combo menu items out of range warn (not blocking) and prevent production-ready", () => {
    const r = evaluateOrderingLinkReadiness(base({ comboItemsAvailableForDates: false, comboItemsOutOfRange: ["Egusi Soup"] }));
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(false);
    expect(check(r, "combo_item_dates")).toBe("warn");
  });

  it("unmapped production-counted components warn and block production-ready but not activation", () => {
    const r = evaluateOrderingLinkReadiness(base({ unmappedComponents: ["Peppered Snail"] }));
    expect(r.canActivate).toBe(true);
    expect(r.productionReady).toBe(false);
    expect(check(r, "unmapped_components")).toBe("warn");
  });
});
