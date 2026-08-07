import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import RunSheetClient from "./run-sheet-client";

type Props = { params: Promise<{ batchId: string }> };

export default async function RunSheetPage({ params }: Props) {
  const session = await requirePermission("view_driver_run_sheet");
  const { batchId } = await params;
  const role = session.selectedRole.role;
  return (
    <RunSheetClient
      batchId={batchId}
      caps={{
        confirm: hasPermission(role, "confirm_direct_delivery"),
        exception: hasPermission(role, "record_direct_exception"),
        collection: hasPermission(role, "record_delivery_collection"),
      }}
    />
  );
}
