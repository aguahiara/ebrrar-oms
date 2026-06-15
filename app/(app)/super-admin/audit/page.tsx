import { requirePermission } from "@/lib/auth";
import { USER_MGMT_EVENT_TYPES } from "@/lib/auth";
import AuditTable from "./audit-table";

export const dynamic = "force-dynamic";

export default async function SuperAdminAuditPage() {
  await requirePermission("manage_users");
  return <AuditTable eventTypes={USER_MGMT_EVENT_TYPES as unknown as string[]} />;
}
