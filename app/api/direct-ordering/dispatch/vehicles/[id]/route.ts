import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { updateVehicle, setVehicleActive } from "@/lib/direct-delivery-ops";

type Ctx = { params: Promise<{ id: string }> };

// PATCH /api/direct-ordering/dispatch/vehicles/[id]
//   { registrationNumber?, description?, active? }
// Protected: manage_direct_vehicles (re-checked per request).
export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_vehicles");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const actor = g.session.user.id;
    const body = (await request.json().catch(() => ({}))) as {
      registrationNumber?: string;
      description?: string | null;
      active?: boolean;
    };
    if (body.active !== undefined) {
      await setVehicleActive(id, body.active, actor);
    }
    if (body.registrationNumber !== undefined || body.description !== undefined) {
      await updateVehicle({
        id,
        registrationNumber: body.registrationNumber,
        description: body.description,
        actor,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update vehicle.";
    return jsonError(e, msg, /already exists/i.test(msg) ? 409 : 400);
  }
}
