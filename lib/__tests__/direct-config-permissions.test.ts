import { describe, expect, it } from "vitest";
import { hasPermission, type Permission } from "../permissions";
import type { UserRole } from "../auth-types";

const DIRECT_PERMS: Permission[] = [
  "manage_direct_orders",
  "manage_direct_combos",
  "manage_retail_pricing",
  "record_direct_order_payment",
  "manage_direct_order_dispatch",
];

const AUTHORISED: UserRole[] = ["ebrrar_super_admin", "ebrrar_operations_admin"];
const UNAUTHORISED: UserRole[] = [
  "kitchen_operations",
  "corporate_admin",
  "corporate_employee",
  "management_viewer",
];

describe("Direct Customer Ordering permissions", () => {
  it("grants all direct-ordering permissions to super admin and operations admin", () => {
    for (const role of AUTHORISED) {
      for (const p of DIRECT_PERMS) {
        expect(hasPermission(role, p)).toBe(true);
      }
    }
  });

  it("denies every direct-ordering permission to all other roles (unauthorised access)", () => {
    for (const role of UNAUTHORISED) {
      for (const p of DIRECT_PERMS) {
        expect(hasPermission(role, p)).toBe(false);
      }
    }
  });

  it("does not accidentally grant kitchen users customer financial permissions", () => {
    expect(hasPermission("kitchen_operations", "record_direct_order_payment")).toBe(false);
    expect(hasPermission("kitchen_operations", "manage_retail_pricing")).toBe(false);
  });
});
