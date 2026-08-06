import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { isCalendarDate } from "@/lib/calendar-date";
import { fetchDirectManifest } from "@/lib/direct-manifest";
import type { FulfilmentMethod } from "@/lib/direct-order-types";

// GET /api/direct-ordering/dispatch/manifest?serviceDay=YYYY-MM-DD&method=&zone=
// Released direct-order packaging manifest. Protected: view_direct_manifest
// (kitchen + management hold this read-only; ops/super full). Permission is
// re-checked here server-side on every request.
export async function GET(request: Request) {
  const g = await guardPermission("view_direct_manifest");
  if (!g.ok) return g.response;
  try {
    const { searchParams } = new URL(request.url);
    const serviceDay = searchParams.get("serviceDay");
    if (!serviceDay || !isCalendarDate(serviceDay)) {
      return NextResponse.json({ error: "A valid serviceDay (YYYY-MM-DD) is required." }, { status: 400 });
    }
    const method = searchParams.get("method");
    const zone = searchParams.get("zone");
    const result = await fetchDirectManifest(serviceDay, {
      fulfilmentMethod: method === "pickup" || method === "delivery" ? (method as FulfilmentMethod) : undefined,
      deliveryZone: zone && zone.trim() !== "" ? zone : undefined,
    });
    return NextResponse.json(result);
  } catch (e) {
    return jsonError(e, "Failed to load manifest.", 500);
  }
}
