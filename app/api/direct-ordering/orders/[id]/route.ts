import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { getDirectOrderDetail } from "@/lib/direct-order-review";
import { evaluateDirectOrderRelease } from "@/lib/direct-order-release";

type Ctx = { params: Promise<{ id: string }> };

// Full direct-order detail + release eligibility. Protected: manage_direct_orders.
export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const detail = await getDirectOrderDetail(id);
    if (!detail) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const { decision } = await evaluateDirectOrderRelease(id);
    return NextResponse.json({ ...detail, release: decision });
  } catch (e) {
    return jsonError(e, "Failed to load direct order.", 500);
  }
}
