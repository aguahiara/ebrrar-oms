import { requirePermission } from "@/lib/auth";
import DirectOrdersClient from "./direct-orders-client";

export default async function DirectOrdersReviewPage() {
  await requirePermission("manage_direct_orders");
  return <DirectOrdersClient />;
}
