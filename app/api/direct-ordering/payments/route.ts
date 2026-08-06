import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { getReconciliation, type ReconciliationFilters } from "@/lib/direct-order-payments-service";
import { summariseReconciliation } from "@/lib/direct-order-payments";
import type { PaymentStatus } from "@/lib/direct-order-types";

// Reconciliation list + summary totals. Protected: view_direct_payments (read-only).
export async function GET(request: Request) {
  const g = await guardPermission("view_direct_payments");
  if (!g.ok) return g.response;
  try {
    const p = new URL(request.url).searchParams;
    const filters: ReconciliationFilters = {
      paymentStatus: (p.get("paymentStatus") as PaymentStatus | null) || null,
      paymentDateFrom: p.get("paymentDateFrom"),
      paymentDateTo: p.get("paymentDateTo"),
      method: p.get("method"),
      outstandingOnly: p.get("outstandingOnly") === "true",
      releaseStatus: (p.get("releaseStatus") as "released" | "unreleased" | null) || null,
      search: p.get("search"),
    };
    const rows = await getReconciliation(filters);
    return NextResponse.json({ rows, summary: summariseReconciliation(rows) });
  } catch (e) {
    return jsonError(e, "Failed to load reconciliation.", 500);
  }
}
