import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { createMenuComponent, fetchMenuComponents } from "@/lib/menu-components";
import type { ComponentType } from "@/lib/direct-order-types";

export async function GET(request: Request) {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    const sp = new URL(request.url).searchParams;
    const category = sp.get("category") as ComponentType | null;
    const activeOnly = sp.get("active") === "true";
    return NextResponse.json(
      await fetchMenuComponents({ category: category ?? undefined, activeOnly }),
    );
  } catch (e) {
    return jsonError(e, "Failed to load components.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_combos");
  if (!g.ok) return g.response;
  try {
    const body = await request.json();
    const created = await createMenuComponent({ ...body, created_by: g.session.user.id });
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
