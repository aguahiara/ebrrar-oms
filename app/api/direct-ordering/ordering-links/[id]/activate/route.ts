import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { activateOrderingLink, deactivateOrderingLink } from "@/lib/ordering-links";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    if (body?.active === false) {
      return NextResponse.json({ link: await deactivateOrderingLink(id) });
    }
    // Activation is gated on readiness (throws with a clear message if blocked).
    return NextResponse.json(await activateOrderingLink(id));
  } catch (e) {
    return jsonError(e);
  }
}
