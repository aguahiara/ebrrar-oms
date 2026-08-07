import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { updateDriver, setDriverActive } from "@/lib/direct-delivery-ops";

type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/direct-ordering/dispatch/drivers/[id]
//   { name?, mobile?, staffUserId?, active? }
// Protected: manage_direct_drivers (re-checked per request).
export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_drivers");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const actor = g.session.user.id;
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      mobile?: string | null;
      staffUserId?: string | null;
      active?: boolean;
    };
    if (body.active !== undefined) {
      await setDriverActive(id, body.active, actor);
    }
    if (body.name !== undefined || body.mobile !== undefined || body.staffUserId !== undefined) {
      await updateDriver({
        id,
        name: body.name,
        mobile: body.mobile,
        staffUserId: body.staffUserId,
        actor,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return jsonError(e, "Failed to update driver.", 400);
  }
}
