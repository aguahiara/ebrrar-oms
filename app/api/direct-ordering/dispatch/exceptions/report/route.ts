import { NextResponse } from "next/server";
import { guardAnyPermission } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { listExceptions } from "@/lib/direct-delivery-ops";
import { renderExceptionReportHtml } from "@/lib/direct-dispatch-docs";

// GET /api/direct-ordering/dispatch/exceptions/report?serviceDay=YYYY-MM-DD
// Printable failed-delivery / exception report.
export async function GET(request: Request) {
  const g = await guardAnyPermission([
    "record_direct_exception",
    "resolve_direct_exception",
    "reconcile_delivery_collection",
    "view_driver_run_sheet",
  ]);
  if (!g.ok) return g.response;
  try {
    const serviceDay = new URL(request.url).searchParams.get("serviceDay");
    if (!serviceDay || !isCalendarDate(serviceDay)) {
      return NextResponse.json({ error: "A valid serviceDay (YYYY-MM-DD) is required." }, { status: 400 });
    }
    const rows = await listExceptions(serviceDay);
    return new NextResponse(renderExceptionReportHtml(serviceDay, rows), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to build report.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
