import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { createDispatchBatch, listDispatchBatches } from "@/lib/direct-dispatch-service";

// GET  /api/direct-ordering/dispatch/batches?serviceDay=YYYY-MM-DD  → list
// POST /api/direct-ordering/dispatch/batches                        → create
// Protected: manage_direct_dispatch (re-checked per request).

export async function GET(request: Request) {
  const g = await guardPermission("manage_direct_dispatch");
  if (!g.ok) return g.response;
  try {
    const serviceDay = new URL(request.url).searchParams.get("serviceDay");
    if (!serviceDay || !isCalendarDate(serviceDay)) {
      return NextResponse.json({ error: "A valid serviceDay (YYYY-MM-DD) is required." }, { status: 400 });
    }
    return NextResponse.json({ batches: await listDispatchBatches(serviceDay) });
  } catch (e) {
    return jsonError(e, "Failed to load batches.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_dispatch");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      serviceDate?: string;
      deliveryZoneId?: string | null;
      routeLabel?: string | null;
      driverId?: string | null;
      vehicleId?: string | null;
      plannedDispatchTime?: string | null;
      notes?: string | null;
    };
    if (!body.serviceDate || !isCalendarDate(body.serviceDate)) {
      return NextResponse.json({ error: "A valid serviceDate (YYYY-MM-DD) is required." }, { status: 400 });
    }
    const res = await createDispatchBatch({
      serviceDate: body.serviceDate,
      deliveryZoneId: body.deliveryZoneId ?? null,
      routeLabel: body.routeLabel ?? null,
      driverId: body.driverId ?? null,
      vehicleId: body.vehicleId ?? null,
      plannedDispatchTime: body.plannedDispatchTime ?? null,
      notes: body.notes ?? null,
      actor: g.session.user.id,
    });
    return NextResponse.json(res);
  } catch (e) {
    return jsonError(e, "Failed to create batch.", 400);
  }
}
