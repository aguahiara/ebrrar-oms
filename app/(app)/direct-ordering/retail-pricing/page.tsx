import { requirePermission } from "@/lib/auth";
import RetailPricingClient from "./retail-pricing-client";

export default async function RetailPricingPage() {
  await requirePermission("manage_retail_pricing");
  return <RetailPricingClient />;
}
