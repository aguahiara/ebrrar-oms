import { requirePermission } from "@/lib/auth";
import BatchesClient from "./batches-client";

export default async function DispatchBatchesPage() {
  await requirePermission("manage_direct_dispatch");
  return <BatchesClient />;
}
