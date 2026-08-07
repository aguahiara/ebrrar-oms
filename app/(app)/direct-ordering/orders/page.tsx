import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import DirectOrdersClient from "./direct-orders-client";

export default async function DirectOrdersReviewPage() {
  const session = await requirePermission("manage_direct_orders");
  const role = session.selectedRole.role;
  return (
    <DirectOrdersClient
      amendCaps={{
        amend: hasPermission(role, "amend_direct_order"),
        regenerate: hasPermission(role, "regenerate_direct_order"),
        cancel: hasPermission(role, "cancel_direct_order"),
        override: hasPermission(role, "override_post_packaging_amendment"),
        viewRevisions: hasPermission(role, "view_direct_revision_history"),
      }}
    />
  );
}
