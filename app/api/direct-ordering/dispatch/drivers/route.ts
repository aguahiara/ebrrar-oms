import { NextResponse } from "next/server";
import { guardAnyPermission, guardPermission, jsonError } from "@/lib/api-auth";
import { listDrivers, createDriver } from "@/lib/direct-dispatch-service";
import { normaliseMobile } from "@/lib/mobile-normalisation";

// GET  → list drivers (assign/dispatch/driver-admin roles)
// POST → create driver (manage_direct_drivers)
export async function GET(request: Request) {
  const g = await guardAnyPermission([
    "assign_direct_delivery",
    "manage_direct_dispatch",
    "manage_direct_drivers",
  ]);
  if (!g.ok) return g.response;
  try {
    const activeOnly = new URL(request.url).searchParams.get("active") === "1";
    return NextResponse.json({ drivers: await listDrivers(activeOnly) });
  } catch (e) {
    return jsonError(e, "Failed to load drivers.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guardPermission("manage_direct_drivers");
  if (!g.ok) return g.response;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      mobile?: string | null;
      staffUserId?: string | null;
    };
    const name = (body.name ?? "").trim();
    if (!name) return NextResponse.json({ error: "Driver name is required." }, { status: 400 });
    const mobile = body.mobile?.trim() || null;
    const norm = mobile ? normaliseMobile(mobile) : null;
    const driver = await createDriver({
      name,
      mobile,
      mobileNormalized: norm && norm.ok ? norm.normalized : null,
      staffUserId: body.staffUserId ?? null,
      actor: g.session.user.id,
    });
    return NextResponse.json(driver);
  } catch (e) {
    return jsonError(e, "Failed to create driver.", 400);
  }
}
