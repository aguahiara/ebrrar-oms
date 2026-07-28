import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { createDirectCombo, fetchDirectCombos } from "@/lib/direct-combos";

export async function GET() {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    return NextResponse.json(await fetchDirectCombos());
  } catch (e) {
    return jsonError(e, "Failed to load combos.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const id = await createDirectCombo(
      { ...body.combo, created_by: g.session.user.id },
      body.components ?? [],
    );
    return NextResponse.json({ id }, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
