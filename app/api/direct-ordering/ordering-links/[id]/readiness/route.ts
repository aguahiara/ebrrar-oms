import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { gatherOrderingLinkReadiness } from "@/lib/ordering-links";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    return NextResponse.json(await gatherOrderingLinkReadiness(id));
  } catch (e) {
    return jsonError(e, "Failed to evaluate readiness.", 500);
  }
}
