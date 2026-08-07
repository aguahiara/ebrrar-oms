import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { resequenceBatch, listBatchOrders } from "@/lib/direct-delivery-ops";

type Ctx = { params: Promise<{ id: string }> };

// GET  → ordered active orders in the batch (for the sequencing UI)
// POST → { orderIds: string[] } atomically resequence
// Protected: sequence_direct_dispatch (re-checked per request).
export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("sequence_direct_dispatch");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    return NextResponse.json({ orders: await listBatchOrders(id) });
  } catch (e) {
    return jsonError(e, "Failed to load batch orders.", 500);
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("sequence_direct_dispatch");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { orderIds?: string[] };
    if (!Array.isArray(body.orderIds) || body.orderIds.length === 0) {
      return NextResponse.json({ error: "orderIds (non-empty array) is required." }, { status: 400 });
    }
    const res = await resequenceBatch(id, body.orderIds, g.session.user.id);
    return NextResponse.json(res as object);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to resequence.";
    return jsonError(e, msg, /cannot|every active|not in this|resequence/i.test(msg) ? 409 : 400);
  }
}
