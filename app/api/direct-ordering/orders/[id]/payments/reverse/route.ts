import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { reverseDirectPayment } from "@/lib/direct-order-payments-service";

type Ctx = { params: Promise<{ id: string }> };

// Reverse a payment (immutable linked reversal). Protected:
// reverse_direct_order_payment (more restricted than recording).
export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("reverse_direct_order_payment");
  if (!g.ok) return g.response;
  try {
    await params; // order id in the path (scoping); the payment id + reason are in the body
    const body = (await request.json().catch(() => ({}))) as { paymentId?: string; reason?: string };
    const paymentId = (body.paymentId ?? "").trim();
    const reason = (body.reason ?? "").trim();
    if (!paymentId) return NextResponse.json({ error: "A payment id is required." }, { status: 400 });
    if (!reason) return NextResponse.json({ error: "A reversal reason is required." }, { status: 400 });

    const result = await reverseDirectPayment(paymentId, reason, g.session.user.id);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json(result);
  } catch (e) {
    return jsonError(e, "Failed to reverse payment.", 500);
  }
}
