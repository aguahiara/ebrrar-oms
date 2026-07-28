import { describe, expect, it } from "vitest";
import {
  assertSingleActiveDefault,
  validateComboComponentCategory,
  validateComboComponentStructuredRef,
  validateComboHasComponents,
  validateCutoff,
  validateEffectiveDateRange,
  validateMenuComponentCategory,
  validateName,
  validateNoDuplicateComboComponents,
  validateNonNegativeFee,
  validateOperationalTreatment,
  validatePositivePrice,
  validatePositiveQuantity,
  validateRetailPriceableRef,
} from "../direct-config-validation";

describe("names & categories", () => {
  it("requires a non-empty name", () => {
    expect(validateName("").ok).toBe(false);
    expect(validateName("   ").ok).toBe(false);
    expect(validateName("Jollof").ok).toBe(true);
  });

  it("restricts menu_components to side/drink/extra", () => {
    expect(validateMenuComponentCategory("side").ok).toBe(true);
    expect(validateMenuComponentCategory("drink").ok).toBe(true);
    expect(validateMenuComponentCategory("extra").ok).toBe(true);
    expect(validateMenuComponentCategory("main").ok).toBe(false);
    expect(validateMenuComponentCategory("protein").ok).toBe(false);
  });

  it("allows all seven categories for combo components", () => {
    for (const t of ["main", "soup", "protein", "side", "swallow", "drink", "extra"]) {
      expect(validateComboComponentCategory(t).ok).toBe(true);
    }
    expect(validateComboComponentCategory("beverage").ok).toBe(false);
  });

  it("validates operational treatment", () => {
    expect(validateOperationalTreatment("kitchen_line").ok).toBe(true);
    expect(validateOperationalTreatment("protein_line").ok).toBe(true);
    expect(validateOperationalTreatment("addon_summary").ok).toBe(true);
    expect(validateOperationalTreatment("magic").ok).toBe(false);
  });
});

describe("numeric validators", () => {
  it("requires positive price and quantity", () => {
    expect(validatePositivePrice(0).ok).toBe(false);
    expect(validatePositivePrice(-5).ok).toBe(false);
    expect(validatePositivePrice(100).ok).toBe(true);
    expect(validatePositiveQuantity(0).ok).toBe(false);
    expect(validatePositiveQuantity(2).ok).toBe(true);
  });

  it("allows a zero delivery fee but not negative", () => {
    expect(validateNonNegativeFee(0).ok).toBe(true);
    expect(validateNonNegativeFee(1500).ok).toBe(true);
    expect(validateNonNegativeFee(-1).ok).toBe(false);
  });
});

describe("dates & cutoff", () => {
  it("validates effective-date ranges", () => {
    expect(validateEffectiveDateRange("2026-07-01", null).ok).toBe(true);
    expect(validateEffectiveDateRange("2026-07-01", "2026-07-31").ok).toBe(true);
    expect(validateEffectiveDateRange("2026-07-31", "2026-07-01").ok).toBe(false);
    expect(validateEffectiveDateRange("not-a-date", null).ok).toBe(false);
  });

  it("validates cutoff timestamps (optional)", () => {
    expect(validateCutoff(null).ok).toBe(true);
    expect(validateCutoff("2026-07-27T09:00").ok).toBe(true);
    expect(validateCutoff("nonsense").ok).toBe(false);
  });
});

describe("single active default price list", () => {
  const existing = [
    { id: "a", is_default: true, status: "active" },
    { id: "b", is_default: false, status: "active" },
  ];
  it("rejects a second active default", () => {
    expect(assertSingleActiveDefault(existing, { id: "c", is_default: true, status: "active" }).ok).toBe(false);
  });
  it("allows updating the existing default in place", () => {
    expect(assertSingleActiveDefault(existing, { id: "a", is_default: true, status: "active" }).ok).toBe(true);
  });
  it("allows a non-default or draft list", () => {
    expect(assertSingleActiveDefault(existing, { id: "c", is_default: false, status: "active" }).ok).toBe(true);
    expect(assertSingleActiveDefault(existing, { id: "c", is_default: true, status: "draft" }).ok).toBe(true);
  });
});

describe("combo component rules", () => {
  it("requires at least one component (any category — standalone allowed)", () => {
    expect(validateComboHasComponents([]).ok).toBe(false);
    expect(validateComboHasComponents([{ component_type: "protein" }]).ok).toBe(true);
    expect(validateComboHasComponents([{ component_type: "drink" }]).ok).toBe(true);
  });

  it("rejects duplicate components but allows different ones of the same category", () => {
    const dupe = [
      { component_type: "side" as const, menu_component_id: "dodo" },
      { component_type: "side" as const, menu_component_id: "dodo" },
    ];
    expect(validateNoDuplicateComboComponents(dupe).ok).toBe(false);
    const distinct = [
      { component_type: "side" as const, menu_component_id: "dodo" },
      { component_type: "side" as const, menu_component_id: "salad" },
    ];
    expect(validateNoDuplicateComboComponents(distinct).ok).toBe(true);
  });

  it("requires a structured menu_item for main and soup, but not for other categories", () => {
    // Main/soup MUST reference a menu_item (no free-typed name).
    expect(validateComboComponentStructuredRef({ component_type: "main" }).ok).toBe(false);
    expect(validateComboComponentStructuredRef({ component_type: "soup" }).ok).toBe(false);
    expect(validateComboComponentStructuredRef({ component_type: "main", menu_item_id: "mi1" }).ok).toBe(true);
    expect(validateComboComponentStructuredRef({ component_type: "soup", menu_item_id: "mi2" }).ok).toBe(true);
    // Protein/side/swallow/drink-only combos stay valid without a menu_item.
    for (const t of ["protein", "side", "swallow", "drink", "extra"] as const) {
      expect(validateComboComponentStructuredRef({ component_type: t }).ok).toBe(true);
    }
  });
});

describe("retail priceable reference", () => {
  it("requires the reference matching the priceable type", () => {
    expect(validateRetailPriceableRef({ priceable_type: "menu_item", menu_item_id: "mi1" }).ok).toBe(true);
    expect(validateRetailPriceableRef({ priceable_type: "menu_item" }).ok).toBe(false);
    expect(validateRetailPriceableRef({ priceable_type: "menu_component", menu_component_id: "mc1" }).ok).toBe(true);
    expect(validateRetailPriceableRef({ priceable_type: "menu_component" }).ok).toBe(false);
    expect(validateRetailPriceableRef({ priceable_type: "protein", protein_name: "Chicken" }).ok).toBe(true);
    expect(validateRetailPriceableRef({ priceable_type: "protein" }).ok).toBe(false);
    expect(validateRetailPriceableRef({ priceable_type: "swallow", swallow_name: "Eba" }).ok).toBe(true);
  });
});
