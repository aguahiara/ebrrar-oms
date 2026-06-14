import { NextRequest, NextResponse } from "next/server";
import { getAppSession, adminListEnrichedAuditEvents } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const session = await getAppSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.selectedRole.role !== "ebrrar_super_admin") {
    return NextResponse.json(
      { error: "Forbidden: Super Admin role required." },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);

  try {
    const result = await adminListEnrichedAuditEvents({
      eventType: searchParams.get("eventType") ?? undefined,
      actorRole: searchParams.get("actorRole") ?? undefined,
      targetEmail: searchParams.get("targetEmail") ?? undefined,
      dateFrom: searchParams.get("dateFrom") ?? undefined,
      dateTo: searchParams.get("dateTo") ?? undefined,
      page: Number(searchParams.get("page") ?? 1),
      pageSize: Number(searchParams.get("pageSize") ?? 50),
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load audit events." },
      { status: 500 },
    );
  }
}
