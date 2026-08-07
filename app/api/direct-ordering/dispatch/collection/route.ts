import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { recordDeliveryCollection } from "@/lib/direct-delivery-ops";
import { isCollectionMethod } from "@/lib/direct-dispatch-status";

// POST /api/direct-ordering/dispatch/collection
//   { orderId, amount, method, reference?, payerName?, notes?, idempotencyKey?,
//     alsoMarkDelivered?, recipient?, deliveryNote? }
// Pay-on-delivery collection via the Activity 8A ledger (never direct writes;
// never reverses). Protected: record_delivery_collection (re-checked per request).
export async function POST(request: Request) {
  const g = await guardPermission("record_delivery_collection");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      orderId?: string;
      amount?: number | string;
      method?: string;
      reference?: string | null;
      payerName?: string | null;
      notes?: string | null;
      idempotencyKey?: string | null;
      alsoMarkDelivered?: boolean;
      recipient?: string | null;
      deliveryNote?: string | null;
    };
    if (!body.orderId) return NextResponse.json({ error: "orderId is required." }, { status: 400 });
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "A positive amount is required." }, { status: 400 });
    }
    if (!body.method || !isCollectionMethod(body.method)) {
      return NextResponse.json({ error: "Method must be cash, pos or bank_transfer." }, { status: 400 });
    }
    const res = await recordDeliveryCollection({
      orderId: body.orderId,
      amount,
      method: body.method,
      reference: body.reference ?? null,
      payerName: body.payerName ?? null,
      notes: body.notes ?? null,
      idempotencyKey: body.idempotencyKey ?? null,
      recordedBy: g.session.user.id,
      alsoMarkDelivered: body.alsoMarkDelivered ?? false,
      recipient: body.recipient ?? null,
      deliveryNote: body.deliveryNote ?? null,
    });
    return NextResponse.json(res as object);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to record collection.";
    const status = /exceeds|already exists|must be|only a dispatched/i.test(msg) ? 409 : 400;
    return jsonError(e, msg, status);
  }
}
