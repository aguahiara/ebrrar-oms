import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { redispatchOrder } from "@/lib/direct-delivery-ops";

// POST /api/direct-ordering/dispatch/redispatch
//   { orderId, newBatchId, driverId?, vehicleId? }
// Protected: redispatch_direct_order (re-checked per request).
export async function POST(request: Request) {
  const g = await guardPermission("redispatch_direct_order");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      orderId?: string;
      newBatchId?: string;
      driverId?: string | null;
      vehicleId?: string | null;
    };
    if (!body.orderId || !body.newBatchId) {
      return NextResponse.json({ error: "orderId and newBatchId are required." }, { status: 400 });
    }
    const res = await redispatchOrder({
      orderId: body.orderId,
      newBatchId: body.newBatchId,
      actor: g.session.user.id,
      driverId: body.driverId ?? null,
      vehicleId: body.vehicleId ?? null,
    });
    return NextResponse.json(res as object);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to re-dispatch.";
    return jsonError(e, msg, /not eligible|no re-dispatch|active|not active|cannot/i.test(msg) ? 409 : 400);
  }
}
