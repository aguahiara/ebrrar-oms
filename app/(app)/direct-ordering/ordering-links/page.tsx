import { requirePermission } from "@/lib/auth";
import OrderingLinksClient from "./ordering-links-client";

export default async function OrderingLinksPage() {
  await requirePermission("manage_direct_orders");
  return <OrderingLinksClient />;
}
