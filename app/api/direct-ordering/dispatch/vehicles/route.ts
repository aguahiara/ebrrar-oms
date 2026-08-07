import { NextResponse } from "next/server";
import { guardAnyPermission, guardPermission, jsonError } from "@/lib/api-auth";
import { listVehicles, createVehicle } from "@/lib/direct-dispatch-service";

// GET  → list vehicles (assign/dispatch/vehicle-admin roles)
// POST → create vehicle (manage_direct_vehicles)
export async function GET(request: Request) {
  const g = await guardAnyPermission([
    "assign_direct_delivery",
    "manage_direct_dispatch",
    "manage_direct_vehicles",
  ]);
  if (!g.ok) return g.response;
  try {
    const activeOnly = new URL(request.url).searchParams.get("active") === "1";
    return NextResponse.json({ vehicles: await listVehicles(activeOnly) });
  } catch (e) {
    return jsonError(e, "Failed to load vehicles.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_vehicles");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      registrationNumber?: string;
      description?: string | null;
    };
    const reg = (body.registrationNumber ?? "").trim();
    if (!reg) return NextResponse.json({ error: "Registration number is required." }, { status: 400 });
    const vehicle = await createVehicle({
      registrationNumber: reg,
      description: body.description?.trim() || null,
      actor: g.session.user.id,
    });
    return NextResponse.json(vehicle);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to create vehicle.";
    const status = /duplicate|unique|already/i.test(msg) ? 409 : 400;
    return jsonError(e, msg, status);
  }
}
