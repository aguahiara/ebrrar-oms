import { requirePermission } from "@/lib/auth";
import FleetClient from "./fleet-client";

export default async function FleetPage() {
  await requirePermission("manage_direct_dispatch");
  return <FleetClient />;
}
