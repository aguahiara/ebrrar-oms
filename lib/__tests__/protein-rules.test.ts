import { describe, expect, it } from "vitest";
import {
  chickenWholeEquivalent,
  identifyProteinType,
  parseProteinText,
  proteinDisplayLabel,
  proteinVariantLabel,
  resolveProteinText,
  splitProteinText,
  toProteinColumns,
} from "../protein-rules";
import type { PortionProteinRule } from "../kitchen-types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function rule(overrides: Partial<PortionProteinRule>): PortionProteinRule {
  return {
    id: "r1",
    portion_profile_id: "p1",
    protein_type: "Beef",
    default_quantity: 1,
    unit: "Pieces",
    default_cut: null,
    default_size: null,
    default_subtype: null,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...overrides,
  };
}

// ─── splitProteinText ─────────────────────────────────────────────────────────

describe("splitProteinText", () => {
  it("splits 'and'-joined proteins", () => {
    expect(splitProteinText("Chicken and Beef")).toEqual(["Chicken", "Beef"]);
  });

  it("splits mixed separators", () => {
    expect(splitProteinText("Fish, Beef & Assorted")).toEqual([
      "Fish",
      "Beef",
      "Assorted",
    ]);
  });

  it("returns empty for the no-protein sentinel and blanks", () => {
    expect(splitProteinText("(No protein)")).toEqual([]);
    expect(splitProteinText("")).toEqual([]);
    expect(splitProteinText(null)).toEqual([]);
  });

  it("keeps single multi-word proteins intact", () => {
    expect(splitProteinText("Assorted meat")).toEqual(["Assorted meat"]);
  });
});

// ─── identifyProteinType ──────────────────────────────────────────────────────

describe("identifyProteinType", () => {
  it("identifies canonical proteins and aliases", () => {
    expect(identifyProteinType("Chicken")).toBe("Chicken");
    expect(identifyProteinType("goat meat")).toBe("Goatmeat");
    expect(identifyProteinType("Assorted")).toBe("Assorted Meat");
    expect(identifyProteinType("cow meat")).toBe("Beef");
  });

  it("identifies a bare fish type as Fish", () => {
    expect(identifyProteinType("Titus")).toBe("Fish");
  });

  it("falls back to the day's vocabulary", () => {
    expect(identifyProteinType("Peppered Pomo", ["Peppered Pomo", "Cowleg"])).toBe(
      "Peppered Pomo",
    );
    expect(identifyProteinType("Cowleg", ["Peppered Pomo", "Cowleg"])).toBe("Cowleg");
  });

  it("returns null for unknown tokens", () => {
    expect(identifyProteinType("Mystery Meat")).toBeNull();
  });
});

// ─── parseProteinText: explicit attributes ────────────────────────────────────

describe("parseProteinText", () => {
  it("extracts explicit quantity and chicken cut", () => {
    const { lines } = parseProteinText("2 pieces Cut 8 Chicken");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      proteinType: "Chicken",
      quantity: 2,
      cut: "Cut 8",
    });
  });

  it("does not read the cut number as a quantity", () => {
    const { lines } = parseProteinText("Chicken Cut 8");
    expect(lines[0].quantity).toBeNull();
    expect(lines[0].cut).toBe("Cut 8");
  });

  it("extracts turkey size and fish subtype", () => {
    const { lines } = parseProteinText("Small Turkey and Titus Fish");
    expect(lines).toEqual([
      expect.objectContaining({ proteinType: "Turkey", size: "Small" }),
      expect.objectContaining({ proteinType: "Fish", subtype: "Titus" }),
    ]);
  });

  it("reports unknown tokens", () => {
    const { lines, unknownTokens } = parseProteinText("Chicken and Wagyu");
    expect(lines).toHaveLength(1);
    expect(unknownTokens).toEqual(["Wagyu"]);
  });
});

// ─── chickenWholeEquivalent (Scenario 3 core math) ────────────────────────────

describe("chickenWholeEquivalent", () => {
  it("Cut 4: 50 pieces = 12.5 whole chickens", () => {
    expect(chickenWholeEquivalent("Cut 4", 50)).toBe(12.5);
  });

  it("Cut 8: 2 pieces = 0.25 whole chicken (Scenario 3)", () => {
    expect(chickenWholeEquivalent("Cut 8", 2)).toBe(0.25);
  });

  it("Cut 10: 10 pieces = 1 whole chicken", () => {
    expect(chickenWholeEquivalent("Cut 10", 10)).toBe(1);
  });

  it("2 pieces of Cut 8 equal 1 piece of Cut 4", () => {
    expect(chickenWholeEquivalent("Cut 8", 2)).toBe(
      chickenWholeEquivalent("Cut 4", 1),
    );
  });

  it("returns null for unknown or missing cuts", () => {
    expect(chickenWholeEquivalent(null, 5)).toBeNull();
    expect(chickenWholeEquivalent("Cut 6", 5)).toBeNull();
  });
});

// ─── resolveProteinText: defaults and assumptions ─────────────────────────────

describe("resolveProteinText", () => {
  it("Scenario 7: Chicken and Beef resolve as separate lines", () => {
    const rules = [
      rule({ protein_type: "Chicken", default_quantity: 1, default_cut: "Cut 4" }),
      rule({ protein_type: "Beef", default_quantity: 2 }),
    ];
    const { lines } = resolveProteinText("Chicken and Beef", rules);
    expect(lines).toEqual([
      expect.objectContaining({
        proteinType: "Chicken",
        quantity: 1,
        cut: "Cut 4",
        wholeChickenEquivalent: 0.25,
      }),
      expect.objectContaining({ proteinType: "Beef", quantity: 2 }),
    ]);
  });

  it("Scenario 4: turkey size unstated → Large assumed and recorded", () => {
    const { lines, assumptions } = resolveProteinText("Turkey", [
      rule({ protein_type: "Turkey", default_quantity: 1 }),
    ]);
    expect(lines[0].size).toBe("Large");
    expect(assumptions).toContainEqual(
      expect.objectContaining({
        issue: "Turkey size not stated",
        severity: "Assumption",
      }),
    );
  });

  it("Scenario 5: fish type unstated → Hake assumed and recorded", () => {
    const { lines, assumptions } = resolveProteinText("Fish", [
      rule({ protein_type: "Fish", default_quantity: 1 }),
    ]);
    expect(lines[0].subtype).toBe("Hake");
    expect(assumptions).toContainEqual(
      expect.objectContaining({
        issue: "Fish type not stated",
        severity: "Assumption",
      }),
    );
  });

  it("chicken cut unstated → customer default applied and recorded", () => {
    const { lines, assumptions } = resolveProteinText("Chicken", [
      rule({ protein_type: "Chicken", default_quantity: 1, default_cut: "Cut 4" }),
    ]);
    expect(lines[0].cut).toBe("Cut 4");
    expect(assumptions).toContainEqual(
      expect.objectContaining({
        issue: "Chicken cut not stated",
        severity: "Assumption",
      }),
    );
  });

  it("Scenario 3: explicit 2 pieces Cut 8 overrides the Cut 4 default", () => {
    const { lines, assumptions } = resolveProteinText("2 pieces Cut 8 Chicken", [
      rule({ protein_type: "Chicken", default_quantity: 1, default_cut: "Cut 4" }),
    ]);
    expect(lines[0]).toMatchObject({
      quantity: 2,
      cut: "Cut 8",
      wholeChickenEquivalent: 0.25,
      isFromDefault: false,
    });
    expect(assumptions).toHaveLength(0);
  });

  it("missing quantity with no rule → Warning fallback of 1", () => {
    const { lines, assumptions } = resolveProteinText("Beef", []);
    expect(lines[0].quantity).toBe(1);
    expect(assumptions).toContainEqual(
      expect.objectContaining({ severity: "Warning" }),
    );
  });

  it("unknown protein → Error assumption", () => {
    const { assumptions } = resolveProteinText("Wagyu", []);
    expect(assumptions).toContainEqual(
      expect.objectContaining({
        issue: 'Unknown protein type: "Wagyu"',
        severity: "Error",
      }),
    );
  });
});

// ─── Display helpers ──────────────────────────────────────────────────────────

describe("display helpers", () => {
  it("variant label prefers cut, then size, then subtype", () => {
    expect(proteinVariantLabel({ cut: "Cut 4", size: null, subtype: null })).toBe("Cut 4");
    expect(proteinVariantLabel({ cut: null, size: "Large", subtype: null })).toBe("Large");
    expect(proteinVariantLabel({ cut: null, size: null, subtype: "Hake" })).toBe("Hake");
    expect(proteinVariantLabel({ cut: null, size: null, subtype: null })).toBe("Standard");
  });

  it("Scenario 10: multiple proteins map to separate manifest columns", () => {
    const { lines } = resolveProteinText("Chicken and Beef and Fish", [
      rule({ protein_type: "Chicken", default_quantity: 1, default_cut: "Cut 4" }),
      rule({ protein_type: "Beef", default_quantity: 2 }),
      rule({ protein_type: "Fish", default_quantity: 1 }),
    ]);
    const labels = lines.map((l) =>
      proteinDisplayLabel({
        protein_type: l.proteinType,
        quantity: l.quantity,
        cut: l.cut,
        size: l.size,
        subtype: l.subtype,
      }),
    );
    expect(toProteinColumns(labels)).toEqual({
      protein1: "Chicken (Cut 4)",
      protein2: "Beef ×2",
      protein3: "Fish (Hake)",
    });
  });

  it("folds a fourth protein into the third column", () => {
    expect(toProteinColumns(["A", "B", "C", "D"])).toEqual({
      protein1: "A",
      protein2: "B",
      protein3: "C, D",
    });
    expect(toProteinColumns([])).toEqual({
      protein1: null,
      protein2: null,
      protein3: null,
    });
  });

  it("manifest label shows variant and non-1 quantity", () => {
    expect(
      proteinDisplayLabel({
        protein_type: "Chicken",
        quantity: 2,
        cut: "Cut 8",
        size: null,
        subtype: null,
      }),
    ).toBe("Chicken (Cut 8 ×2)");
    expect(
      proteinDisplayLabel({
        protein_type: "Beef",
        quantity: 1,
        cut: null,
        size: null,
        subtype: null,
      }),
    ).toBe("Beef");
  });
});
