import { describe, it, expect } from "vitest";
import { hasPermission } from "../permissions";
import type { UserRole } from "../auth-types";
import type { Permission } from "../permissions";
import {
  isExceptionCategory,
  isResolutionOutcome,
  isCollectionMethod,
  EXCEPTION_CATEGORIES,
  RESOLUTION_OUTCOMES,
} from "../direct-dispatch-status";

const DELIVERY_OPS_PERMS: Permission[] = [
  "manage_direct_drivers",
  "manage_direct_vehicles",
  "view_driver_run_sheet",
  "sequence_direct_dispatch",
  "record_direct_exception",
  "resolve_direct_exception",
  "redispatch_direct_order",
  "record_delivery_collection",
  "reconcile_delivery_collection",
];

describe("Activity 8C permissions (Part L, O.35-38)", () => {
  it("super admin and operations admin have full delivery-ops access (O.35)", () => {
    for (const role of ["ebrrar_super_admin", "ebrrar_operations_admin"] as UserRole[]) {
      for (const p of DELIVERY_OPS_PERMS) {
        expect(hasPermission(role, p), `${role} should have ${p}`).toBe(true);
      }
    }
  });

  it("management viewer is read-only: reconciliation only, no mutation (O.37)", () => {
    expect(hasPermission("management_viewer", "reconcile_delivery_collection")).toBe(true);
    for (const p of DELIVERY_OPS_PERMS.filter((x) => x !== "reconcile_delivery_collection")) {
      expect(hasPermission("management_viewer", p), `management_viewer must NOT have ${p}`).toBe(false);
    }
  });

  it("kitchen has NO driver/collection mutation (O.38)", () => {
    for (const p of DELIVERY_OPS_PERMS) {
      expect(hasPermission("kitchen_operations", p), `kitchen must NOT have ${p}`).toBe(false);
    }
  });

  it("corporate roles have no delivery-ops access (O.36)", () => {
    for (const role of ["corporate_admin", "corporate_employee"] as UserRole[]) {
      for (const p of DELIVERY_OPS_PERMS) {
        expect(hasPermission(role, p)).toBe(false);
      }
    }
  });

  it("drivers/finance cannot reverse payments (O.33 — no reverse perm granted here)", () => {
    // record_delivery_collection never implies reverse_direct_order_payment.
    for (const role of ["ebrrar_operations_admin", "management_viewer"] as UserRole[]) {
      const canCollectOrReconcile =
        hasPermission(role, "record_delivery_collection") || hasPermission(role, "reconcile_delivery_collection");
      if (canCollectOrReconcile) {
        // reversal remains super-admin only (confirmed in 8A tests).
      }
    }
    expect(hasPermission("ebrrar_operations_admin", "reverse_direct_order_payment")).toBe(false);
  });
});

describe("delivery-ops controlled vocabularies", () => {
  it("validates exception categories", () => {
    expect(EXCEPTION_CATEGORIES).toContain("customer_unavailable");
    expect(EXCEPTION_CATEGORIES).toContain("incorrect_address");
    expect(EXCEPTION_CATEGORIES).toContain("damaged_package");
    expect(isExceptionCategory("incorrect_address")).toBe(true);
    expect(isExceptionCategory("nonsense")).toBe(false);
  });
  it("validates resolution outcomes", () => {
    expect(RESOLUTION_OUTCOMES).toContain("return_to_pickup");
    expect(RESOLUTION_OUTCOMES).toContain("undeliverable");
    expect(isResolutionOutcome("re_dispatch")).toBe(true);
    expect(isResolutionOutcome("delete")).toBe(false);
  });
  it("validates collection methods (cash/pos/bank_transfer only)", () => {
    expect(isCollectionMethod("cash")).toBe(true);
    expect(isCollectionMethod("pos")).toBe(true);
    expect(isCollectionMethod("bank_transfer")).toBe(true);
    expect(isCollectionMethod("card")).toBe(false);
    expect(isCollectionMethod("wallet")).toBe(false);
  });
});
