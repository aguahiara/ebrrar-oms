import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { hasPermission } from "@/lib/permissions";
import { getDirectOrderDetail } from "@/lib/direct-order-review";
import { evaluateDirectOrderRelease } from "@/lib/direct-order-release";
import { getPaymentLedger } from "@/lib/direct-order-payments-service";

type Ctx = { params: Promise<{ id: string }> };

// Full direct-order detail + release eligibility + payment ledger.
// Protected: manage_direct_orders. Ledger included only for view_direct_payments.
export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const detail = await getDirectOrderDetail(id);
    if (!detail) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const { decision } = await evaluateDirectOrderRelease(id);
    const canViewPayments = hasPermission(g.session.selectedRole.role, "view_direct_payments");
    const ledger = canViewPayments ? await getPaymentLedger(id) : [];
    return NextResponse.json({ ...detail, release: decision, ledger, canViewPayments });
  } catch (e) {
    return jsonError(e, "Failed to load direct order.", 500);
  }
}
