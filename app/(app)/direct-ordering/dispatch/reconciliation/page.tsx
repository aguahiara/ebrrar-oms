import { requirePermission } from "@/lib/auth";
import ReconciliationClient from "./reconciliation-client";

export default async function ReconciliationPage() {
  await requirePermission("reconcile_delivery_collection");
  return <ReconciliationClient />;
}
