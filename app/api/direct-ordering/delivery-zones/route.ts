import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { createDeliveryZone, fetchDeliveryZones } from "@/lib/delivery-zones";

export async function GET(request: Request) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const activeOnly = new URL(request.url).searchParams.get("active") === "true";
    return NextResponse.json(await fetchDeliveryZones(activeOnly));
  } catch (e) {
    return jsonError(e, "Failed to load delivery zones.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const created = await createDeliveryZone({ ...body, created_by: g.session.user.id });
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
