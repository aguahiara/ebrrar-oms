import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import ExceptionsClient from "./exceptions-client";

export default async function ExceptionsPage() {
  const session = await requirePermission("record_direct_exception");
  const role = session.selectedRole.role;
  return (
    <ExceptionsClient
      caps={{
        resolve: hasPermission(role, "resolve_direct_exception"),
        redispatch: hasPermission(role, "redispatch_direct_order"),
      }}
    />
  );
}
