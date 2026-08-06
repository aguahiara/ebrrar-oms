import { requirePermission } from "@/lib/auth";
import PaymentsClient from "./payments-client";

export default async function DirectPaymentsPage() {
  await requirePermission("view_direct_payments");
  return <PaymentsClient />;
}
