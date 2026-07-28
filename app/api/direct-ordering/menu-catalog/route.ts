import { NextResponse } from "next/server";
import { guardAnyPermission, jsonError } from "@/lib/api-auth";
import { fetchMenuItemsForVersion, fetchPublishedGlobalMenuWeeks } from "@/lib/menu-catalog";

// Read-only menu catalogue for the retail-pricing and combo menu-item pickers.
// No versionId → published global weeks; ?versionId=… → that week's items.
export async function GET(request: Request) {
  const g = await guardAnyPermission(["manage_retail_pricing", "manage_direct_combos"]);
  if (!g.ok) return g.response;
  try {
    const versionId = new URL(request.url).searchParams.get("versionId");
    if (versionId) {
      return NextResponse.json(await fetchMenuItemsForVersion(versionId));
    }
    return NextResponse.json(await fetchPublishedGlobalMenuWeeks());
  } catch (e) {
    return jsonError(e, "Failed to load menu catalogue.", 500);
  }
}
