import { requirePermission } from "@/lib/auth";
import CombosClient from "./combos-client";

export default async function CombosPage() {
  await requirePermission("manage_direct_combos");
  return <CombosClient />;
}
