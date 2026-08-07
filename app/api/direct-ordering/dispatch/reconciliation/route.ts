import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { fetchReconciliation } from "@/lib/direct-delivery-ops";
import { renderReconciliationHtml } from "@/lib/direct-dispatch-docs";

// GET /api/direct-ordering/dispatch/reconciliation?serviceDay=YYYY-MM-DD&format=json|html
// Daily collection reconciliation (payment ledger is the financial source).
// Protected: reconcile_delivery_collection (read-only; finance/management).
export async function GET(request: Request) {
  const g = await guardPermission("reconcile_delivery_collection");
  if (!g.ok) return g.response;
  try {
    const { searchParams } = new URL(request.url);
    const serviceDay = searchParams.get("serviceDay");
    if (!serviceDay || !isCalendarDate(serviceDay)) {
      return NextResponse.json({ error: "A valid serviceDay (YYYY-MM-DD) is required." }, { status: 400 });
    }
    const recon = await fetchReconciliation(serviceDay);
    if ((searchParams.get("format") ?? "json") === "html") {
      return new NextResponse(renderReconciliationHtml(recon), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return NextResponse.json(recon);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load reconciliation.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
