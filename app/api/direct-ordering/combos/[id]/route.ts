import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import {
  archiveDirectCombo,
  fetchDirectComboWithComponents,
  setDirectComboComponents,
  updateDirectCombo,
} from "@/lib/direct-combos";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const combo = await fetchDirectComboWithComponents(id);
    if (!combo) return NextResponse.json({ error: "Combo not found." }, { status: 404 });
    return NextResponse.json(combo);
  } catch (e) {
    return jsonError(e, "Failed to load combo.", 500);
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = await request.json();
    if (body?.archive) {
      return NextResponse.json(await archiveDirectCombo(id));
    }
    if (Array.isArray(body?.components)) {
      await setDirectComboComponents(id, body.components);
    }
    const updated = body?.combo
      ? await updateDirectCombo(id, { ...body.combo, updated_by: g.session.user.id })
      : (await fetchDirectComboWithComponents(id))?.combo;
    return NextResponse.json(updated);
  } catch (e) {
    return jsonError(e);
  }
}
