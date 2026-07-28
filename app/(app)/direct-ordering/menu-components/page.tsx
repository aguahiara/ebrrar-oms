import { requirePermission } from "@/lib/auth";
import MenuComponentsClient from "./menu-components-client";

export default async function MenuComponentsPage() {
  await requirePermission("manage_direct_combos");
  return <MenuComponentsClient />;
}
