import { requirePermission } from "@/lib/auth";
import DeliveryZonesClient from "./delivery-zones-client";

export default async function DeliveryZonesPage() {
  await requirePermission("manage_direct_orders");
  return <DeliveryZonesClient />;
}
