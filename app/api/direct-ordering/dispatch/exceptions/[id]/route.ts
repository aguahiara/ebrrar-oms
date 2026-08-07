import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { resolveException } from "@/lib/direct-delivery-ops";
import { isResolutionOutcome } from "@/lib/direct-dispatch-status";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/direct-ordering/dispatch/exceptions/[id]
//   { outcome, reason }
// Protected: resolve_direct_exception (re-checked per request).
export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("resolve_direct_exception");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { outcome?: string; reason?: string };
    if (!body.outcome || !isResolutionOutcome(body.outcome)) {
      return NextResponse.json({ error: "A valid resolution outcome is required." }, { status: 400 });
    }
    const reason = (body.reason ?? "").trim();
    if (!reason) return NextResponse.json({ error: "A resolution reason is required." }, { status: 400 });

    const res = await resolveException({
      exceptionId: id,
      outcome: body.outcome,
      reason,
      actor: g.session.user.id,
    });
    return NextResponse.json(res as object);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to resolve exception.";
    return jsonError(e, msg, /reason|invalid|not found/i.test(msg) ? 409 : 400);
  }
}
