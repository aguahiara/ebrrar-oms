import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { fetchKitchenAssumptions } from "@/lib/kitchen-summary";

/**
 * Exception / Assumption Report data (Phase 1 portioning module).
 * Rows are persisted whenever a Kitchen Production Summary is generated.
 */
export async function GET(request: Request) {
  // Service-role kitchen data — gate to internal viewers (blocks corporate/public).
  const g = await guardPermission("view_kitchen_quantities");
  if (!g.ok) return g.response;
  try {
    const { searchParams } = new URL(request.url);
    const serviceDay = searchParams.get("day") ?? "";
    const customerId = searchParams.get("customerId") ?? undefined;
    const severity = searchParams.get("severity") ?? undefined;

    if (!isCalendarDate(serviceDay)) {
      return NextResponse.json(
        { error: "A valid day (YYYY-MM-DD) query parameter is required." },
        { status: 400 },
      );
    }

    const rows = await fetchKitchenAssumptions({ serviceDay, customerId, severity });
    return NextResponse.json(rows);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load assumptions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
