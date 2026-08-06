import { describe, it, expect } from "vitest";
import { hasPermission } from "../permissions";
import type { UserRole } from "../auth-types";

describe("direct payment permissions (Section H, O.14/O.15)", () => {
  it("super admin can record, view, reverse and override", () => {
    for (const p of ["record_direct_order_payment", "view_direct_payments", "reverse_direct_order_payment", "override_unpaid_release"] as const) {
      expect(hasPermission("ebrrar_super_admin", p)).toBe(true);
    }
  });

  it("operations admin can record/view/override but NOT reverse (reversal restricted)", () => {
    expect(hasPermission("ebrrar_operations_admin", "record_direct_order_payment")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "view_direct_payments")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "override_unpaid_release")).toBe(true);
    expect(hasPermission("ebrrar_operations_admin", "reverse_direct_order_payment")).toBe(false);
  });

  it("management viewer gets read-only reconciliation only", () => {
    expect(hasPermission("management_viewer", "view_direct_payments")).toBe(true);
    for (const p of ["record_direct_order_payment", "reverse_direct_order_payment", "override_unpaid_release"] as const) {
      expect(hasPermission("management_viewer", p)).toBe(false);
    }
  });

  it("kitchen and corporate roles have no payment access at all", () => {
    const noAccess: UserRole[] = ["kitchen_operations", "corporate_admin", "corporate_employee"];
    for (const role of noAccess) {
      for (const p of ["record_direct_order_payment", "view_direct_payments", "reverse_direct_order_payment", "override_unpaid_release"] as const) {
        expect(hasPermission(role, p)).toBe(false);
      }
    }
  });
});
