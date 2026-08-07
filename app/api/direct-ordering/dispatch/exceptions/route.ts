import { NextResponse } from "next/server";
import { guardAnyPermission, guardPermission, jsonError } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { listExceptions, recordDeliveryFailure } from "@/lib/direct-delivery-ops";
import { isExceptionCategory } from "@/lib/direct-dispatch-status";

// GET  → exceptions for a service day (viewers: record/resolve/reconcile)
// POST → record a structured delivery failure (record_direct_exception)
export async function GET(request: Request) {
  const g = await guardAnyPermission([
    "record_direct_exception",
    "resolve_direct_exception",
    "reconcile_delivery_collection",
    "view_driver_run_sheet",
  ]);
  if (!g.ok) return g.response;
  try {
    const { searchParams } = new URL(request.url);
    const serviceDay = searchParams.get("serviceDay");
    if (!serviceDay || !isCalendarDate(serviceDay)) {
      return NextResponse.json({ error: "A valid serviceDay (YYYY-MM-DD) is required." }, { status: 400 });
    }
    const openOnly = searchParams.get("open") === "1";
    return NextResponse.json({ exceptions: await listExceptions(serviceDay, openOnly) });
  } catch (e) {
    return jsonError(e, "Failed to load exceptions.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("record_direct_exception");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      orderId?: string;
      category?: string;
      reason?: string;
      details?: string | null;
      nextActionDate?: string | null;
      eligibleForRedispatch?: boolean;
      managementReviewRequired?: boolean;
      idempotencyKey?: string | null;
    };
    if (!body.orderId) return NextResponse.json({ error: "orderId is required." }, { status: 400 });
    if (!body.category || !isExceptionCategory(body.category)) {
      return NextResponse.json({ error: "A valid exception category is required." }, { status: 400 });
    }
    const reason = (body.reason ?? "").trim();
    if (!reason) return NextResponse.json({ error: "A failure reason is required." }, { status: 400 });

    const res = await recordDeliveryFailure({
      orderId: body.orderId,
      actor: g.session.user.id,
      category: body.category,
      reason,
      details: body.details ?? null,
      nextActionDate: body.nextActionDate ?? null,
      eligibleForRedispatch: body.eligibleForRedispatch ?? true,
      managementReviewRequired: body.managementReviewRequired ?? false,
      idempotencyKey: body.idempotencyKey ?? null,
    });
    return NextResponse.json(res);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to record exception.";
    return jsonError(e, msg, /only a dispatched|reason/i.test(msg) ? 409 : 400);
  }
}
