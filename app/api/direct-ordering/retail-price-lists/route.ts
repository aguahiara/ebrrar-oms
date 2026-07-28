import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { createRetailPriceList, fetchRetailPriceLists } from "@/lib/retail-pricing";

export async function GET() {
  const g = await guardPermission("manage_retail_pricing");
  if (!g.ok) return g.response;
  try {
    return NextResponse.json(await fetchRetailPriceLists());
  } catch (e) {
    return jsonError(e, "Failed to load price lists.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_retail_pricing");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const created = await createRetailPriceList({ ...body, created_by: g.session.user.id });
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
