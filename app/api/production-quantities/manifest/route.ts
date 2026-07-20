import { NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { fetchPackingManifest } from "@/lib/manifest";

/** Packing / Customer Manifest data (Phase 1 portioning module). */
export async function GET(request: Request) {
  const session = await getAppSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { searchParams } = new URL(request.url);
    const serviceDay = searchParams.get("day") ?? "";
    const customerId = searchParams.get("customerId") ?? undefined;

    if (!isCalendarDate(serviceDay)) {
      return NextResponse.json(
        { error: "A valid day (YYYY-MM-DD) query parameter is required." },
        { status: 400 },
      );
    }

    const manifest = await fetchPackingManifest(serviceDay, customerId);
    return NextResponse.json(manifest);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to build manifest.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
