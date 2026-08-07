import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { fetchRevisionHistory } from "@/lib/direct-order-amendment";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/direct-ordering/orders/[id]/revisions
// Revision history + latest diff. Protected: view_direct_revision_history
// (management_viewer read-only; ops/super full).
export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("view_direct_revision_history");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    return NextResponse.json(await fetchRevisionHistory(id));
  } catch (e) {
    return jsonError(e, "Failed to load revision history.", 500);
  }
}
