import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { deactivateRetailPrice, updateRetailPrice } from "@/lib/retail-pricing";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_retail_pricing");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = await request.json();
    // A dedicated deactivate flag, or a normal field patch.
    const updated = body?.deactivate
      ? await deactivateRetailPrice(id)
      : await updateRetailPrice(id, body);
    return NextResponse.json(updated);
  } catch (e) {
    return jsonError(e);
  }
}
