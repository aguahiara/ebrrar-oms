import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { fetchOrderingLinkWithZones, updateOrderingLink } from "@/lib/ordering-links";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const data = await fetchOrderingLinkWithZones(id);
    if (!data) return NextResponse.json({ error: "Ordering link not found." }, { status: 404 });
    return NextResponse.json(data);
  } catch (e) {
    return jsonError(e, "Failed to load ordering link.", 500);
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = await request.json();
    const updated = await updateOrderingLink(id, { ...body, updated_by: g.session.user.id });
    return NextResponse.json(updated);
  } catch (e) {
    return jsonError(e);
  }
}
