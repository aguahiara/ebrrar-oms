import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import ManifestClient from "./manifest-client";

// Packaging manifest for released direct orders (Activity 8B).
// Viewable by anyone with view_direct_manifest (kitchen + management read-only;
// ops/super full). Action capabilities are passed to the client and re-enforced
// server-side on every mutation.
export default async function DirectManifestPage() {
  const session = await requirePermission("view_direct_manifest");
  const role = session.selectedRole.role;
  return (
    <ManifestClient
      caps={{
        packaging: hasPermission(role, "manage_direct_packaging"),
        assign: hasPermission(role, "assign_direct_delivery"),
        confirm: hasPermission(role, "confirm_direct_delivery"),
        dispatch: hasPermission(role, "manage_direct_dispatch"),
      }}
    />
  );
}
