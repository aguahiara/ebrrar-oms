import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { addRetailPrice, fetchRetailPrices } from "@/lib/retail-pricing";

export async function GET(request: Request) {
  const g = await guardPermission("manage_retail_pricing");
  if (!g.ok) return g.response;
  try {
    const listId = new URL(request.url).searchParams.get("listId");
    if (!listId) return NextResponse.json({ error: "listId is required." }, { status: 400 });
    return NextResponse.json(await fetchRetailPrices(listId));
  } catch (e) {
    return jsonError(e, "Failed to load retail prices.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_retail_pricing");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const created = await addRetailPrice(body);
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
