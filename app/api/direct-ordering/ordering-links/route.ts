import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { createOrderingLink, fetchOrderingLinks } from "@/lib/ordering-links";

export async function GET() {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    return NextResponse.json(await fetchOrderingLinks());
  } catch (e) {
    return jsonError(e, "Failed to load ordering links.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const created = await createOrderingLink({ ...body, created_by: g.session.user.id });
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
