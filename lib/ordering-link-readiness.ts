// Pure configuration-readiness evaluation for a public ordering link.
// The server gathers the facts (menu/pricing/component/zone/profile state) and
// this function turns them into a readiness summary. It decides whether a link
// may be ACTIVATED (no hard failures) and whether the configuration may be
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
  /** An active default retail price list is available. */
  activeDefaultPriceListExists: boolean;
  /** Every selected orderable item has a valid retail price. */
  allSelectedItemsPriced: boolean;
  unpricedItems: string[];
  /** Every combo component referenced by the link is active. */
  allComboComponentsActive: boolean;
  inactiveComboComponents: string[];
  /** Delivery-zone configuration is valid (e.g. delivery enabled ⇒ ≥1 active zone). */
  deliveryConfigValid: boolean;
  /** Ordering cutoff is a valid timestamp (or intentionally unset). */
  cutoffValid: boolean;
  /** Direct Customers portion profile status. */
  portionProfileStatus: PortionProfileStatus;
  /** Production-counted components lacking a meal-category mapping. */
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

  // 1. Published global menu for the selected dates (no unrelated-week fallback).
  checks.push({
    key: "menu",
    label: "Published global menu exists for the selected dates",
    status: input.menuResolvesForAllDates ? "pass" : "fail",
    detail: input.menuResolvesForAllDates
      ? undefined
      : `No published global menu for: ${input.datesWithoutMenu.join(", ") || "selected dates"}.`,
  });

  // 2. Active/default retail price list.
  checks.push({
    key: "price_list",
    label: "Active default retail price list available",
    status: input.activeDefaultPriceListExists ? "pass" : "fail",
  });

  // 3. Selected items have valid retail prices.
  checks.push({
    key: "item_prices",
    label: "Selected items have valid retail prices",
    status: input.allSelectedItemsPriced ? "pass" : "fail",
    detail: input.allSelectedItemsPriced
      ? undefined
      : `Unpriced: ${input.unpricedItems.join(", ")}.`,
  });

  // 4. Combo components active.
  checks.push({
    key: "combo_components",
    label: "Selected combo components are active",
    status: input.allComboComponentsActive ? "pass" : "fail",
    detail: input.allComboComponentsActive
      ? undefined
      : `Inactive: ${input.inactiveComboComponents.join(", ")}.`,
  });

  // 5. Delivery-zone configuration valid.
  checks.push({
    key: "delivery",
    label: "Delivery-zone configuration is valid",
    status: input.deliveryConfigValid ? "pass" : "fail",
  });

  // 6. Cutoff valid.
  checks.push({
    key: "cutoff",
    label: "Ordering cutoff is valid",
    status: input.cutoffValid ? "pass" : "fail",
  });

  // 7. Direct Customers portion profile — Active pass; Draft/other WARN (not a
  //    blocker, but not production-ready).
  const profileActive = input.portionProfileStatus === "Active";
  checks.push({
    key: "portion_profile",
    label: "Direct Customers portion profile is Active (production-ready)",
    status: profileActive ? "pass" : "warn",
    detail: profileActive
      ? undefined
      : `Portion profile is ${input.portionProfileStatus}. Orders will not enter production counts until it is Active.`,
  });

  // 8. Unmapped production-counted components — WARN.
  const hasUnmapped = input.unmappedComponents.length > 0;
  checks.push({
    key: "unmapped_components",
    label: "All production-counted components are mapped to a meal category",
    status: hasUnmapped ? "warn" : "pass",
    detail: hasUnmapped ? `Unmapped: ${input.unmappedComponents.join(", ")}.` : undefined,
  });

  const failures = checks.filter((c) => c.status === "fail").map((c) => c.detail ?? c.label);
  const warnings = checks.filter((c) => c.status === "warn").map((c) => c.detail ?? c.label);

  const canActivate = failures.length === 0;
  const productionReady = canActivate && profileActive && !hasUnmapped;

  return { checks, canActivate, productionReady, warnings, failures };
}
