import { supabase } from "@/lib/supabase";
import { NextResponse } from "next/server";
import { guardAnyPermission } from "@/lib/api-auth";

/** Returns active customers with both id and display_name — used by forms that need UUIDs. */
export async function GET() {
  // Widely consumed by internal staff pages (menu, portion profiles, production
  // quantities, kitchen, invitations). Post-8A the shared client is RLS-exempt,
  // so gate to internal read permissions (corporate roles never reach this).
  const g = await guardAnyPermission([
    "view_kitchen_quantities",
    "manage_customers",
    "manage_menus",
    "view_portion_profiles",
    "manage_users",
  ]);
  if (!g.ok) return g.response;
  const { data, error } = await supabase
    .from("customer")
    .select("id, display_name")
    .neq("status", "Inactive")
    .order("display_name");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data ?? []);
}
