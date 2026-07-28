// Pure configuration-readiness evaluation for a public ordering link.
// The server gathers the facts (menu/pricing/component/combo/zone/profile state)
// and this function turns them into a readiness summary. It decides whether a
// link may be ACTIVATED (no hard failures) and whether the configuration may be
// claimed PRODUCTION-READY (stricter: portion profile Active, no warnings).
//
// A Draft portion profile does NOT block activation but produces a prominent
// warning and prevents any production-ready claim.

export type PortionProfileStatus = "Active" | "Draft" | "Superseded" | "Inactive" | "None";

export type ReadinessInput = {
  /** Published GLOBAL menu exists for every selected service date (exact week). */
  menuResolvesForAllDates: boolean;
  /** Selected dates with no exact-week published global menu (no fallback). */
  datesWithoutMenu: string[];

  /** A retail price list is resolvable for the link (its own, or the default). */
  priceListPresent: boolean;
  /** That price list is active AND not past its effective_to. */
  priceListActiveAndCurrent: boolean;

  /** Every main/soup menu item in the link's dates has an active retail price. */
  allMainSoupItemsPriced: boolean;
  unpricedMenuItems: string[];

  /** Every active standalone component has an active retail price. */
  allStandaloneComponentsPriced: boolean;
  unpricedComponents: string[];

  /** Every active combo has a valid price. */
  allCombosPriced: boolean;
  unpricedCombos: string[];

  /** Every combo component referenced by an active combo is active. */
  allComboComponentsActive: boolean;
  inactiveComboComponents: string[];

  /** Every structured combo menu_item is available for the link's dates (WARN). */
  comboItemsAvailableForDates: boolean;
  comboItemsOutOfRange: string[];

  /** Delivery-zone configuration is valid (delivery ⇒ all associated zones active). */
  deliveryConfigValid: boolean;
  /** Ordering cutoff is a valid timestamp (or intentionally unset). */
  cutoffValid: boolean;
  /** Direct Customers portion profile status. */
  portionProfileStatus: PortionProfileStatus;
  /** Production-counted components lacking a meal-category mapping (WARN). */
  unmappedComponents: string[];
};

export type ReadinessCheckStatus = "pass" | "warn" | "fail";

export type ReadinessCheck = {
  key: string;
  label: string;
  status: ReadinessCheckStatus;
  detail?: string;
};

export type ReadinessSummary = {
  checks: ReadinessCheck[];
  /** No hard failures — the link may be activated. */
  canActivate: boolean;
  /** Stricter: safe to claim the configuration is production-ready. */
  productionReady: boolean;
  /** Prominent warnings the operator must acknowledge (e.g. Draft profile). */
  warnings: string[];
  failures: string[];
};

export function evaluateOrderingLinkReadiness(input: ReadinessInput): ReadinessSummary {
  const checks: ReadinessCheck[] = [];
  const fail = (key: string, label: string, ok: boolean, detail?: string) =>
    checks.push({ key, label, status: ok ? "pass" : "fail", detail: ok ? undefined : detail });
  const warn = (key: string, label: string, ok: boolean, detail?: string) =>
    checks.push({ key, label, status: ok ? "pass" : "warn", detail: ok ? undefined : detail });

  // ── Hard requirements (block activation) ──
  fail("menu", "Published global menu exists for the selected dates", input.menuResolvesForAllDates,
    `No published global menu for: ${input.datesWithoutMenu.join(", ") || "selected dates"}.`);
  fail("price_list_present", "A retail price list is configured", input.priceListPresent);
  fail("price_list_current", "The retail price list is active and not expired", input.priceListActiveAndCurrent);
  fail("main_soup_priced", "Every main meal / soup has an active retail price", input.allMainSoupItemsPriced,
    `Unpriced: ${input.unpricedMenuItems.join(", ")}.`);
  fail("components_priced", "Every standalone component has an active retail price", input.allStandaloneComponentsPriced,
    `Unpriced: ${input.unpricedComponents.join(", ")}.`);
  fail("combos_priced", "Every active combo has a valid price", input.allCombosPriced,
    `Unpriced combos: ${input.unpricedCombos.join(", ")}.`);
  fail("combo_components_active", "Selected combo components are active", input.allComboComponentsActive,
    `Inactive: ${input.inactiveComboComponents.join(", ")}.`);
  fail("delivery", "Delivery-zone configuration is valid", input.deliveryConfigValid);
  fail("cutoff", "Ordering cutoff is valid", input.cutoffValid);

  // ── Warnings (do not block activation; block production-ready) ──
  warn("combo_item_dates", "Combo menu items are available for the service dates",
    input.comboItemsAvailableForDates, `Out of range: ${input.comboItemsOutOfRange.join(", ")}.`);

  const profileActive = input.portionProfileStatus === "Active";
  checks.push({
    key: "portion_profile",
    label: "Direct Customers portion profile is Active (production-ready)",
    status: profileActive ? "pass" : "warn",
    detail: profileActive
      ? undefined
      : `Portion profile is ${input.portionProfileStatus}. Orders will not enter production counts until it is Active.`,
  });

  const hasUnmapped = input.unmappedComponents.length > 0;
  warn("unmapped_components", "All production-counted components are mapped to a meal category",
    !hasUnmapped, `Unmapped: ${input.unmappedComponents.join(", ")}.`);

  const failures = checks.filter((c) => c.status === "fail").map((c) => c.detail ?? c.label);
  const warnings = checks.filter((c) => c.status === "warn").map((c) => c.detail ?? c.label);

  const canActivate = failures.length === 0;
  const productionReady = canActivate && profileActive && warnings.length === 0;

  return { checks, canActivate, productionReady, warnings, failures };
}
