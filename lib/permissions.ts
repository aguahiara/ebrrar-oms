// Central permission map — single source of truth for role labels, landing
// routes, navigation, and permission flags.
// Do not scatter role logic across files; import from here.

import type { UserRole } from "@/lib/auth-types";

// ─── Role metadata ────────────────────────────────────────────────────────────

export const ROLE_LABELS: Record<UserRole, string> = {
  ebrrar_super_admin:      "Ebrrar Super Admin",
  ebrrar_operations_admin: "Ebrrar Operations Admin",
  kitchen_operations:      "Kitchen Operations",
  corporate_admin:         "Corporate Admin",
  corporate_employee:      "Corporate Employee",
  management_viewer:       "Management Viewer",
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  ebrrar_super_admin:      "Full system access including users, settings, and all operations.",
  ebrrar_operations_admin: "Day-to-day operations: orders, menus, production, and exceptions.",
  kitchen_operations:      "Read-only access to released dashboards and kitchen reports.",
  corporate_admin:         "Manage your company's orders, menus, and employees.",
  corporate_employee:      "Submit and view your own meal selections.",
  management_viewer:       "Read-only access to management dashboards and production reports.",
};

export const ROLE_LANDING: Record<UserRole, string> = {
  ebrrar_super_admin:      "/admin/dashboard",
  ebrrar_operations_admin: "/admin/dashboard",
  kitchen_operations:      "/kitchen/dashboard",
  corporate_admin:         "/corporate/dashboard",
  corporate_employee:      "/employee/orders",
  management_viewer:       "/management/dashboard",
};

// ─── Navigation items ─────────────────────────────────────────────────────────

export type NavItem = {
  label: string;
  href: string;
  children?: NavItem[];
};

// Direct Customer Ordering internal administration group (Phase 1 / Activity 5).
// Shared by the two Ebrrar-internal admin roles. Not a "Dashboard".
const DIRECT_ORDERING_NAV: NavItem = {
  label: "Direct Customer Ordering",
  href: "#",
  children: [
    { label: "Direct Orders", href: "/direct-ordering/orders" },
    { label: "Payments", href: "/direct-ordering/payments" },
    { label: "Packaging Manifest", href: "/direct-ordering/manifest" },
    { label: "Packaging & Dispatch", href: "/direct-ordering/dispatch" },
    { label: "Dispatch Batches", href: "/direct-ordering/dispatch/batches" },
    { label: "Delivery Exceptions", href: "/direct-ordering/dispatch/exceptions" },
    { label: "Collection Reconciliation", href: "/direct-ordering/dispatch/reconciliation" },
    { label: "Drivers & Vehicles", href: "/direct-ordering/dispatch/fleet" },
    { label: "Retail Pricing", href: "/direct-ordering/retail-pricing" },
    { label: "Menu Components", href: "/direct-ordering/menu-components" },
    { label: "Standard Combos", href: "/direct-ordering/combos" },
    { label: "Delivery Zones", href: "/direct-ordering/delivery-zones" },
    { label: "Ordering Links", href: "/direct-ordering/ordering-links" },
  ],
};

export const ROLE_NAV: Record<UserRole, NavItem[]> = {
  ebrrar_super_admin: [
    { label: "Dashboard", href: "/admin/dashboard" },
    { label: "Customers", href: "/customers" },
    { label: "Menus", href: "/menu" },
    { label: "Portion Profiles", href: "/portion-profiles" },
    {
      label: "Orders",
      href: "#",
      children: [
        { label: "Upload Orders", href: "/upload" },
        { label: "Manual Orders", href: "/orders/manual" },
        { label: "Exceptions", href: "/exceptions" },
        { label: "Order Review", href: "/dashboard" },
      ],
    },
    {
      label: "Production",
      href: "#",
      children: [
        { label: "Daily Dashboard", href: "/production/daily-dashboard" },
        { label: "Kitchen Quantities", href: "/production-quantities" },
        { label: "Kitchen Summary", href: "/production-quantities/kitchen-summary" },
        { label: "Packing Manifest", href: "/production-quantities/manifest" },
        { label: "Exception Report", href: "/production-quantities/assumptions" },
      ],
    },
    DIRECT_ORDERING_NAV,
    { label: "Reports", href: "/management/dashboard" },
    { label: "Users & Roles", href: "/super-admin/users" },
    { label: "Audit Trail", href: "/super-admin/audit" },
    { label: "Invitations", href: "/admin/invitations" },
    { label: "Audit Log", href: "/admin/audit" },
  ],

  ebrrar_operations_admin: [
    { label: "Dashboard", href: "/admin/dashboard" },
    { label: "Customers", href: "/customers" },
    { label: "Menus", href: "/menu" },
    { label: "Portion Profiles", href: "/portion-profiles" },
    {
      label: "Orders",
      href: "#",
      children: [
        { label: "Upload Orders", href: "/upload" },
        { label: "Manual Orders", href: "/orders/manual" },
        { label: "Exceptions", href: "/exceptions" },
        { label: "Order Review", href: "/dashboard" },
      ],
    },
    {
      label: "Production",
      href: "#",
      children: [
        { label: "Daily Dashboard", href: "/production/daily-dashboard" },
        { label: "Kitchen Quantities", href: "/production-quantities" },
        { label: "Kitchen Summary", href: "/production-quantities/kitchen-summary" },
        { label: "Packing Manifest", href: "/production-quantities/manifest" },
        { label: "Exception Report", href: "/production-quantities/assumptions" },
      ],
    },
    DIRECT_ORDERING_NAV,
    { label: "Reports", href: "/management/dashboard" },
  ],

  kitchen_operations: [
    { label: "Today's Dashboard", href: "/kitchen/dashboard" },
    { label: "Kitchen Summary", href: "/production-quantities/kitchen-summary" },
    { label: "Kitchen Quantities", href: "/production-quantities" },
    { label: "Packing Manifest", href: "/production-quantities/manifest" },
    { label: "Direct Packaging Manifest", href: "/direct-ordering/manifest" },
    { label: "Exception Report", href: "/production-quantities/assumptions" },
    { label: "Portion Specs", href: "/portion-profiles" },
    { label: "Order Review", href: "/dashboard" },
  ],

  corporate_admin: [
    { label: "My Dashboard", href: "/corporate/dashboard" },
    { label: "Menu Approval", href: "/corporate/dashboard" },
    {
      label: "Submit Orders",
      href: "#",
      children: [{ label: "Upload Schedule", href: "/upload" }],
    },
  ],

  corporate_employee: [
    { label: "My Meal Orders", href: "/employee/orders" },
    { label: "Weekly Menu", href: "/employee/orders" },
  ],

  management_viewer: [
    { label: "Management Dashboard", href: "/management/dashboard" },
    { label: "Production Reports", href: "/production-quantities" },
    { label: "Direct Packaging Manifest", href: "/direct-ordering/manifest" },
    { label: "Collection Reconciliation", href: "/direct-ordering/dispatch/reconciliation" },
    { label: "Customer Summaries", href: "/dashboard" },
  ],
};

// ─── Route allow-lists ────────────────────────────────────────────────────────
// Each role may access routes whose prefix appears in this list.
// proxy.ts and layout.tsx use this for role-based route guarding.

export const ROLE_ALLOWED_PREFIXES: Record<UserRole, string[]> = {
  ebrrar_super_admin: ["/"],           // full access
  ebrrar_operations_admin: [
    "/admin/dashboard",
    "/customers",
    "/menu",
    "/portion-profiles",
    "/production",
    "/production-quantities",
    "/upload",
    "/orders",
    "/exceptions",
    "/dashboard",
    "/assignments",
    "/customer-menu",
    "/management/dashboard",
    "/direct-ordering",
    "/api/direct-ordering",
    "/api/",
  ],
  kitchen_operations: [
    "/kitchen/dashboard",
    "/production-quantities",
    "/portion-profiles",
    "/dashboard",
    "/direct-ordering/manifest",
    "/api/production-quantities",
    "/api/portion-profiles",
    "/api/direct-ordering/dispatch",
  ],
  corporate_admin: [
    "/corporate/dashboard",
    "/upload",
    "/customer-menu",
    "/api/upload",
    "/api/customer-menu",
    "/api/customers",
  ],
  corporate_employee: [
    "/employee/orders",
    "/customer-menu",
    "/api/customer-menu",
  ],
  management_viewer: [
    "/management/dashboard",
    "/production-quantities",
    "/dashboard",
    "/direct-ordering/manifest",
    "/direct-ordering/dispatch/reconciliation",
    "/api/production-quantities",
    "/api/direct-ordering/dispatch",
  ],
};

// ─── Permission flags ─────────────────────────────────────────────────────────

export type Permission =
  | "manage_users"
  | "manage_customers"
  | "manage_menus"
  | "manage_portion_profiles"
  | "view_portion_profiles"
  | "generate_production_quantities"
  | "view_kitchen_quantities"
  | "manage_orders"
  | "upload_orders"
  | "resolve_exceptions"
  | "release_dashboard"
  | "view_reports"
  | "view_audit"
  | "manage_settings"
  | "submit_employee_order"
  | "approve_menu"
  | "submit_corporate_summary"
  | "manage_invitations"
  // ── Direct Customer Ordering (Phase 1) ──
  | "manage_direct_orders"
  | "manage_direct_combos"
  | "manage_retail_pricing"
  | "record_direct_order_payment"
  | "view_direct_payments"
  | "reverse_direct_order_payment"
  | "override_unpaid_release"
  | "manage_direct_order_dispatch"
  // ── Direct Customer packaging & dispatch (Activity 8B) ──
  | "view_direct_manifest"
  | "manage_direct_packaging"
  | "manage_direct_dispatch"
  | "assign_direct_delivery"
  | "confirm_direct_delivery"
  // ── Direct delivery operations (Activity 8C) ──
  | "manage_direct_drivers"
  | "manage_direct_vehicles"
  | "view_driver_run_sheet"
  | "sequence_direct_dispatch"
  | "record_direct_exception"
  | "resolve_direct_exception"
  | "redispatch_direct_order"
  | "record_delivery_collection"
  | "reconcile_delivery_collection"
  // ── Direct order amendment / regeneration (Activity 8D) ──
  | "amend_direct_order"
  | "regenerate_direct_order"
  | "cancel_direct_order"
  | "override_post_packaging_amendment"
  | "view_direct_revision_history";

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  ebrrar_super_admin: [
    "manage_users",
    "manage_customers",
    "manage_menus",
    "manage_portion_profiles",
    "view_portion_profiles",
    "generate_production_quantities",
    "view_kitchen_quantities",
    "manage_orders",
    "upload_orders",
    "resolve_exceptions",
    "release_dashboard",
    "view_reports",
    "view_audit",
    "manage_settings",
    "manage_invitations",
    // Direct Customer Ordering
    "manage_direct_orders",
    "manage_direct_combos",
    "manage_retail_pricing",
    "record_direct_order_payment",
    "view_direct_payments",
    "reverse_direct_order_payment",
    "override_unpaid_release",
    "manage_direct_order_dispatch",
    // Packaging & dispatch — full
    "view_direct_manifest",
    "manage_direct_packaging",
    "manage_direct_dispatch",
    "assign_direct_delivery",
    "confirm_direct_delivery",
    // Delivery operations (8C) — full
    "manage_direct_drivers",
    "manage_direct_vehicles",
    "view_driver_run_sheet",
    "sequence_direct_dispatch",
    "record_direct_exception",
    "resolve_direct_exception",
    "redispatch_direct_order",
    "record_delivery_collection",
    "reconcile_delivery_collection",
    // Amendment / regeneration (8D) — full, incl. post-packaging override
    "amend_direct_order",
    "regenerate_direct_order",
    "cancel_direct_order",
    "override_post_packaging_amendment",
    "view_direct_revision_history",
  ],
  ebrrar_operations_admin: [
    "manage_customers",
    "manage_menus",
    "manage_portion_profiles",
    "view_portion_profiles",
    "generate_production_quantities",
    "view_kitchen_quantities",
    "manage_orders",
    "upload_orders",
    "resolve_exceptions",
    "release_dashboard",
    "view_reports",
    // Direct Customer Ordering
    "manage_direct_orders",
    "manage_direct_combos",
    "manage_retail_pricing",
    "record_direct_order_payment",
    "view_direct_payments",
    // Reversal is intentionally NOT granted to operations admin (super-admin only).
    "override_unpaid_release",
    "manage_direct_order_dispatch",
    // Packaging & dispatch — full operational
    "view_direct_manifest",
    "manage_direct_packaging",
    "manage_direct_dispatch",
    "assign_direct_delivery",
    "confirm_direct_delivery",
    // Delivery operations (8C) — full operational
    "manage_direct_drivers",
    "manage_direct_vehicles",
    "view_driver_run_sheet",
    "sequence_direct_dispatch",
    "record_direct_exception",
    "resolve_direct_exception",
    "redispatch_direct_order",
    "record_delivery_collection",
    "reconcile_delivery_collection",
    // Amendment / regeneration (8D) — pre-release amendment + controlled
    // regeneration + cancellation + revision history. NOT the post-packaging
    // override (super-admin only, per Part F "stronger permission").
    "amend_direct_order",
    "regenerate_direct_order",
    "cancel_direct_order",
    "view_direct_revision_history",
  ],
  // Kitchen users read direct-order production & add-on summaries through their
  // existing view_kitchen_quantities permission — they are intentionally NOT
  // granted any direct-order management or customer financial permission.
  kitchen_operations: [
    "view_portion_profiles",
    "view_kitchen_quantities",
    // Kitchen sees the released packaging manifest and updates packaging state.
    "view_direct_manifest",
    "manage_direct_packaging",
  ],
  corporate_admin: [
    "upload_orders",
    "approve_menu",
    "submit_corporate_summary",
    "view_reports",
  ],
  corporate_employee: [
    "submit_employee_order",
  ],
  management_viewer: [
    "view_kitchen_quantities",
    "view_reports",
    // Read-only reconciliation summaries only (no record/reverse/override).
    "view_direct_payments",
    // Read-only packaging manifest summary (no packaging/dispatch mutation).
    "view_direct_manifest",
    // Finance-style read-only collection reconciliation (no dispatch mutation).
    "reconcile_delivery_collection",
    // Read-only revision history (no amendment/regeneration/cancellation).
    "view_direct_revision_history",
  ],
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function canAccessRoute(path: string, role: UserRole): boolean {
  const prefixes = ROLE_ALLOWED_PREFIXES[role];
  if (!prefixes) return false;
  if (prefixes.includes("/")) return true; // super admin full access
  return prefixes.some((prefix) => path.startsWith(prefix));
}

// Routes that any authenticated user can access regardless of role
export const SHARED_AUTHENTICATED_ROUTES = [
  "/select-role",
  "/auth/",
  "/unauthorized",
  "/auth/suspended",
];

// Public routes (no auth required)
export const PUBLIC_ROUTES = ["/login", "/auth/callback"];
