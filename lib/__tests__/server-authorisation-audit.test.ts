// Activity 8B — Part A: Server-authorisation audit (tests S.43 + S.44).
//
// Activity 8A switched the shared data client (lib/supabase.ts) to the
// service_role key, which is RLS-exempt. proxy.ts gates /api/* on
// AUTHENTICATION only (ROLE_ALLOWED_PREFIXES is applied to pages, not API
// routes), so every route that touches the service-role client must perform its
// OWN explicit permission check. These tests lock in the corrected gates:
//   1. the permission map denies the roles that must not reach each route;
//   2. each corrected route file still contains an explicit guard (regression
//      guard — a future edit that drops the guard fails this test);
//   3. no client bundle can import a service-role client or the service key.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { hasPermission } from "../permissions";
import type { UserRole } from "../auth-types";
import type { Permission } from "../permissions";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const CORPORATE_AND_PUBLIC: UserRole[] = ["corporate_admin", "corporate_employee"];

// Each corrected route → the permission(s) that gate it and the roles that MUST
// be denied (privilege-escalation surface closed by the audit).
const CORRECTED_ROUTES: Array<{
  file: string;
  guardPattern: RegExp;
  allow: { role: UserRole; anyOf: Permission[] }[];
  deny: UserRole[];
}> = [
  {
    file: "app/api/menu/save/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/menu/publish/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_super_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/menu/[id]/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/menu/list/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/upload/route.ts",
    guardPattern: /guardPermission\("upload_orders"\)/,
    allow: [{ role: "corporate_admin", anyOf: ["upload_orders"] }],
    deny: ["kitchen_operations", "management_viewer", "corporate_employee"],
  },
  {
    file: "app/api/upload/preview/route.ts",
    guardPattern: /guardPermission\("upload_orders"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["upload_orders"] }],
    deny: ["kitchen_operations", "management_viewer", "corporate_employee"],
  },
  {
    file: "app/api/exceptions/resolve/route.ts",
    guardPattern: /guardPermission\("resolve_exceptions"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["resolve_exceptions"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/customers/route.ts",
    guardPattern: /guardAnyPermission\(\[\s*"manage_customers",\s*"manage_menus",\s*"upload_orders"\s*\]\)/,
    allow: [{ role: "corporate_admin", anyOf: ["upload_orders"] }],
    deny: ["kitchen_operations", "management_viewer", "corporate_employee"],
  },
  {
    file: "app/api/customers/full/route.ts",
    guardPattern: /guardAnyPermission\(\[/,
    allow: [
      { role: "kitchen_operations", anyOf: ["view_kitchen_quantities"] },
      { role: "management_viewer", anyOf: ["view_kitchen_quantities"] },
    ],
    deny: [...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/assignments/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/orders/manual/menu/route.ts",
    guardPattern: /guardPermission\("manage_orders"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_orders"] }],
    deny: ["management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/dashboard/release/route.ts",
    guardPattern: /hasPermission\(session\.selectedRole\.role, "release_dashboard"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["release_dashboard"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  // ── Activity 9 acceptance hardening: pre-existing service-role routes that
  //    ran with only an authentication check are now permission-gated. ──
  {
    file: "app/api/upload/reject/route.ts",
    guardPattern: /guardPermission\("upload_orders"\)/,
    allow: [{ role: "corporate_admin", anyOf: ["upload_orders"] }],
    deny: ["kitchen_operations", "management_viewer", "corporate_employee"],
  },
  {
    file: "app/api/menu/preview/route.ts",
    guardPattern: /guardPermission\("manage_menus"\)/,
    allow: [{ role: "ebrrar_operations_admin", anyOf: ["manage_menus"] }],
    deny: ["kitchen_operations", "management_viewer", ...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/production-quantities/route.ts",
    guardPattern: /guardPermission\("view_kitchen_quantities"\)/,
    allow: [{ role: "kitchen_operations", anyOf: ["view_kitchen_quantities"] }],
    deny: [...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/production-quantities/kitchen-summary/route.ts",
    guardPattern: /guardPermission\("view_kitchen_quantities"\)/,
    allow: [{ role: "kitchen_operations", anyOf: ["view_kitchen_quantities"] }],
    deny: [...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/production-quantities/assumptions/route.ts",
    guardPattern: /guardPermission\("view_kitchen_quantities"\)/,
    allow: [{ role: "management_viewer", anyOf: ["view_kitchen_quantities"] }],
    deny: [...CORPORATE_AND_PUBLIC],
  },
  {
    file: "app/api/production-quantities/manifest/route.ts",
    guardPattern: /guardPermission\("view_kitchen_quantities"\)/,
    allow: [{ role: "kitchen_operations", anyOf: ["view_kitchen_quantities"] }],
    deny: [...CORPORATE_AND_PUBLIC],
  },
];

describe("Server-authorisation audit — permission map (S.43)", () => {
  for (const route of CORRECTED_ROUTES) {
    it(`${route.file} allows intended roles`, () => {
      for (const a of route.allow) {
        expect(
          a.anyOf.some((p) => hasPermission(a.role, p)),
          `${a.role} should reach ${route.file}`,
        ).toBe(true);
      }
    });

    it(`${route.file} denies under-privileged roles`, () => {
      for (const role of route.deny) {
        const canReach = route.allow[0].anyOf.some((p) => hasPermission(role, p));
        // Deny list roles must not hold ANY of the gating permissions.
        expect(canReach, `${role} must NOT reach ${route.file}`).toBe(false);
      }
    });
  }
});

describe("Server-authorisation audit — route guards present (S.43)", () => {
  for (const route of CORRECTED_ROUTES) {
    it(`${route.file} contains an explicit permission guard`, () => {
      const src = read(route.file);
      expect(route.guardPattern.test(src), `guard missing in ${route.file}`).toBe(true);
    });
  }
});

describe("No service-role key / client exposure (S.44)", () => {
  it("service-role client modules are server-only", () => {
    for (const f of ["lib/supabase.ts", "lib/supabase-server.ts"]) {
      expect(read(f)).toContain('import "server-only"');
    }
  });

  it("no 'use client' file imports a service-role client or the service key", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (entry === "node_modules" || entry === ".next" || entry === ".git") continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry === "__tests__") continue; // test files legitimately mention these tokens
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
          const src = readFileSync(full, "utf8");
          if (!src.includes('"use client"')) continue;
          if (
            /from "@\/lib\/supabase"/.test(src) ||
            /createSupabaseServiceClient/.test(src) ||
            /SUPABASE_SERVICE_ROLE_KEY/.test(src)
          ) {
            offenders.push(full);
          }
        }
      }
    };
    walk(join(ROOT, "app"));
    walk(join(ROOT, "lib"));
    expect(offenders, `client components importing a service client: ${offenders.join(", ")}`).toEqual([]);
  });
});
