import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { getPaymentLedger, recordDirectPayment } from "@/lib/direct-order-payments-service";
import { isSupportedPaymentMethod } from "@/lib/direct-order-payments";

type Ctx = { params: Promise<{ id: string }> };

// GET the immutable payment ledger for an order. Protected: view_direct_payments.
export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("view_direct_payments");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    return NextResponse.json({ ledger: await getPaymentLedger(id) });
  } catch (e) {
    return jsonError(e, "Failed to load payment ledger.", 500);
  }
}

// POST — record a manual payment. Protected: record_direct_order_payment.
// The browser never touches the ledger table or the RPC directly.
export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("record_direct_order_payment");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Payment amount must be greater than zero." }, { status: 400 });
    }
    const method = String(body.paymentMethod ?? "");
    if (!isSupportedPaymentMethod(method)) {
      return NextResponse.json({ error: "Unsupported payment method." }, { status: 400 });
    }

    const result = await recordDirectPayment(
      {
        directOrderId: id,
        amount,
        paymentMethod: method,
        paymentDate: (body.paymentDate as string) || null,
        reference: (body.reference as string) || null,
        payerName: (body.payerName as string) || null,
        receivingAccount: (body.receivingAccount as string) || null,
        notes: (body.notes as string) || null,
        evidenceRef: (body.evidenceRef as string) || null,
        idempotencyKey: (body.idempotencyKey as string) || null,
      },
      g.session.user.id,
    );
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json(result);
  } catch (e) {
    return jsonError(e, "Failed to record payment.", 500);
  }
}
