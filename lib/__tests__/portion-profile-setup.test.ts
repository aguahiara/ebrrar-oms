import { describe, expect, it } from "vitest";
import {
  canAccessRoute,
  hasPermission,
  ROLE_NAV,
} from "../permissions";
import { findProteinRule, resolveProteinText } from "../protein-rules";
import type { PortionProteinRule } from "../kitchen-types";

// ─── Requirement 8: corporate roles cannot access portion profiles ───────────

describe("portion profile access control", () => {
  const PORTION_ROUTES = [
    "/portion-profiles",
    "/portion-profiles/mappings",
    "/portion-profiles/meal-categories",
    "/api/portion-profiles",
    "/api/meal-mappings",
    "/api/meal-categories",
  ];

  it.each(["corporate_admin", "corporate_employee"] as const)(
    "%s has no route access and no portion permissions",
    (role) => {
      for (const route of PORTION_ROUTES) {
        expect(canAccessRoute(route, role)).toBe(false);
      }
      expect(hasPermission(role, "manage_portion_profiles")).toBe(false);
      expect(hasPermission(role, "view_portion_profiles")).toBe(false);
      // Nothing in their navigation points at portion profiles either.
      const hrefs = ROLE_NAV[role].flatMap((n) => [
        n.href,
        ...(n.children?.map((c) => c.href) ?? []),
      ]);
      expect(hrefs.some((h) => h.startsWith("/portion-profiles"))).toBe(false);
    },
  );

  it.each(["ebrrar_super_admin", "ebrrar_operations_admin"] as const)(
    "%s can manage portion profiles",
    (role) => {
      expect(hasPermission(role, "manage_portion_profiles")).toBe(true);
      expect(canAccessRoute("/portion-profiles", role)).toBe(true);
    },
  );

  it("kitchen_operations can view but not manage (API writes return 403)", () => {
    expect(hasPermission("kitchen_operations", "view_portion_profiles")).toBe(true);
    expect(hasPermission("kitchen_operations", "manage_portion_profiles")).toBe(false);
  });

  it("management_viewer cannot manage portion profiles", () => {
    expect(hasPermission("management_viewer", "manage_portion_profiles")).toBe(false);
  });
});

// ─── Requirement 5: the six standard protein rules match order text ──────────

describe("standard protein rules (profile quick-add)", () => {
  // Mirrors STANDARD_PROTEIN_RULES seeded by the profile UI's
  // "+ Add Standard Proteins" button — canonical vocabulary spellings.
  const STANDARD: PortionProteinRule[] = [
    { protein_type: "Beef", default_cut: null, default_size: null, default_subtype: null },
    { protein_type: "Assorted Meat", default_cut: null, default_size: null, default_subtype: null },
    { protein_type: "Goatmeat", default_cut: null, default_size: null, default_subtype: null },
    { protein_type: "Chicken", default_cut: "Cut 4", default_size: null, default_subtype: null },
    { protein_type: "Turkey", default_cut: null, default_size: "Large", default_subtype: null },
    { protein_type: "Fish", default_cut: null, default_size: null, default_subtype: "Hake" },
  ].map((r, i) => ({
    id: `r${i}`,
    portion_profile_id: "p1",
    default_quantity: 1,
    unit: "Pieces" as const,
    sort_order: i,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    ...r,
  }));

  it("each standard rule is found for its own canonical name", () => {
    for (const rule of STANDARD) {
      expect(findProteinRule(rule.protein_type, STANDARD)?.id).toBe(rule.id);
    }
  });

  it("order-text spellings resolve to the seeded rules (incl. aliases)", () => {
    // "Assorted" and "goat meat" are common order spellings; they must land
    // on the canonical "Assorted Meat" / "Goatmeat" rules.
    const { lines, assumptions } = resolveProteinText(
      "Assorted and goat meat and Chicken and Turkey and Fish and Beef",
      STANDARD,
    );
    const types = lines.map((l) => l.proteinType).sort();
    expect(types).toEqual(
      ["Assorted Meat", "Beef", "Chicken", "Fish", "Goatmeat", "Turkey"].sort(),
    );
    // Every line got a quantity from its rule — no Warnings, no Errors.
    expect(assumptions.every((a) => a.severity === "Assumption")).toBe(true);
    // Chicken/Turkey/Fish picked up their default variants.
    expect(lines.find((l) => l.proteinType === "Chicken")?.cut).toBe("Cut 4");
    expect(lines.find((l) => l.proteinType === "Turkey")?.size).toBe("Large");
    expect(lines.find((l) => l.proteinType === "Fish")?.subtype).toBe("Hake");
  });
});
