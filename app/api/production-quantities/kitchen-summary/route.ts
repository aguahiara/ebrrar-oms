import { NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { generateKitchenSummary, saveKitchenAssumptions } from "@/lib/kitchen-summary";

/**
 * Kitchen Production Summary (Phase 1 portioning module).
 *
 * POST body:
 *   service_day    — required, YYYY-MM-DD
 *   customer_id    — optional filter
 *   released_only  — optional, default true (matches the legacy report)
 *   save_assumptions — optional; persists the run's assumption rows so the
 *                      Exception / Assumption Report can read them later.
 *
 * Nested under /api/production-quantities so the existing role allow-list
 * prefixes (kitchen_operations, management_viewer) cover it unchanged.
 */
export async function POST(request: Request) {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    const { service_day, customer_id, released_only, save_assumptions } = body;

    if (!service_day || !isCalendarDate(service_day)) {
      return NextResponse.json(
        { error: "A valid service_day (YYYY-MM-DD) is required." },
        { status: 400 },
      );
    }

    const report = await generateKitchenSummary(service_day, {
      customerId: customer_id ?? undefined,
      releasedOnly: released_only ?? true,
    });

    let savedAssumptions = 0;
    if (save_assumptions) {
      savedAssumptions = await saveKitchenAssumptions(service_day, report.assumptions);
    }

    return NextResponse.json({ ...report, saved_assumptions: savedAssumptions });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate summary.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
