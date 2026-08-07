import { NextResponse } from "next/server";
import { guardAnyPermission, jsonError } from "@/lib/api-auth";
import { hasPermission, type Permission } from "@/lib/permissions";
import {
  amendDirectOrder,
  regenerateProduction,
  cancelDirectOrder,
  type AmendmentInput,
} from "@/lib/direct-order-amendment";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/direct-ordering/orders/[id]/amendments
//   { action: "amend" | "regenerate" | "cancel", ... }
// Each action re-checks its own permission server-side. The browser never calls
// the RPCs directly — everything flows through here.
const ACTION_PERMISSION: Record<string, Permission> = {
  amend: "amend_direct_order",
  regenerate: "regenerate_direct_order",
  cancel: "cancel_direct_order",
};

export async function POST(request: Request, { params }: Ctx) {
  const g = await guardAnyPermission(["amend_direct_order", "regenerate_direct_order", "cancel_direct_order"]);
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const actor = g.session.user.id;
    const role = g.session.selectedRole.role;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action ?? "");

    const required = ACTION_PERMISSION[action];
    if (!required) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    if (!hasPermission(role, required)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (action === "amend") {
      const res = await amendDirectOrder(id, actor, body as unknown as AmendmentInput);
      return NextResponse.json(res);
    }

    if (action === "regenerate") {
      // The post-packaging/dispatch high-risk gate needs the stronger permission
      // AND an explicit acknowledgement.
      const wantsOverride = body.override === true;
      const canOverride = hasPermission(role, "override_post_packaging_amendment");
      const override =
        wantsOverride && canOverride
          ? { provided: true, reason: String(body.overrideReason ?? "").trim() || null }
          : undefined;
      const res = await regenerateProduction(id, actor, override);
      return NextResponse.json(res);
    }

    if (action === "cancel") {
      const reason = String(body.reason ?? "").trim();
      // Post-release cancellation elevation: the caller must explicitly acknowledge.
      const elevated = body.acknowledge === true;
      const res = await cancelDirectOrder(id, actor, reason, elevated);
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Amendment failed.";
    const status = /cannot|require|not been released|reason|left the kitchen|progressed|elevated|dispatched/i.test(msg)
      ? 409
      : 400;
    return jsonError(e, msg, status);
  }
}
