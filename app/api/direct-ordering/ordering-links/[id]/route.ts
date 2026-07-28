import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { updateOrderingLink } from "@/lib/ordering-links";

type Ctx = { params: Promise<{ id: string }> };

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
