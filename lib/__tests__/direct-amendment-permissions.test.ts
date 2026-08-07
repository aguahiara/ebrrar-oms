import { describe, it, expect } from "vitest";
import { hasPermission } from "../permissions";
import type { UserRole } from "../auth-types";
import type { Permission } from "../permissions";

const AMEND_PERMS: Permission[] = [
  "amend_direct_order",
  "regenerate_direct_order",
  "cancel_direct_order",
  "override_post_packaging_amendment",
  "view_direct_revision_history",
];

describe("Activity 8D permissions (Part K, P.40/P.41)", () => {
  it("super admin has full amendment/regeneration access incl. post-packaging override (P.40)", () => {
    for (const p of AMEND_PERMS) expect(hasPermission("ebrrar_super_admin", p)).toBe(true);
  });

  it("operations admin gets amend/regenerate/cancel + history but NOT the post-packaging override", () => {
    expect(hasPermission("ebrrar_operations_admin", "amend_direct_order")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "regenerate_direct_order")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "cancel_direct_order")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "view_direct_revision_history")).toBe(true);
    // Post-packaging amendment override is super-admin-only ("stronger permission").
    expect(hasPermission("ebrrar_operations_admin", "override_post_packaging_amendment")).toBe(false);
  });

  it("management viewer is read-only: revision history only, no mutation (finance visibility)", () => {
    expect(hasPermission("management_viewer", "view_direct_revision_history")).toBe(true);
    for (const p of AMEND_PERMS.filter((x) => x !== "view_direct_revision_history")) {
      expect(hasPermission("management_viewer", p)).toBe(false);
    }
  });

  it("kitchen has no commercial amendment (P.41)", () => {
    for (const p of AMEND_PERMS) expect(hasPermission("kitchen_operations", p)).toBe(false);
  });

  it("corporate roles have no amendment access", () => {
    for (const role of ["corporate_admin", "corporate_employee"] as UserRole[]) {
      for (const p of AMEND_PERMS) expect(hasPermission(role, p)).toBe(false);
    }
  });
});
