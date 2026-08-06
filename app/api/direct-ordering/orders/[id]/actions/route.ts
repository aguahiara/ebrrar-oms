import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { hasPermission } from "@/lib/permissions";
import {
  transitionDirectOrder,
  addDirectOrderNote,
  type ReviewAction,
} from "@/lib/direct-order-review";
import { releaseDirectOrder } from "@/lib/direct-order-release";

type Ctx = { params: Promise<{ id: string }> };

// Staff review mutations: hold | unhold | reject | note | release.
// Protected: manage_direct_orders — permission is re-checked on EVERY mutation.
// The browser never calls the production RPC directly; it flows through here.
export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_orders");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const actor = g.session.user.id;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      note?: string | null;
      paymentOverride?: boolean;
      overrideReason?: string | null;
    };
    const action = body.action;

    if (action === "hold" || action === "unhold" || action === "reject") {
      const result = await transitionDirectOrder(id, action as ReviewAction, actor, body.note);
      if (!result.ok) return NextResponse.json({ error: result.message }, { status: 409 });
      return NextResponse.json(result);
    }

    if (action === "note") {
      const note = (body.note ?? "").trim();
      if (!note) return NextResponse.json({ error: "A note is required." }, { status: 400 });
      await addDirectOrderNote(id, note, actor);
      return NextResponse.json({ ok: true });
    }

    if (action === "release") {
      const override = body.paymentOverride === true
        ? { provided: true, reason: (body.overrideReason ?? "").trim() || null }
        : undefined;
      // Applying the unpaid-payment override requires the dedicated permission.
      if (override?.provided && !hasPermission(g.session.selectedRole.role, "override_unpaid_release")) {
        return NextResponse.json(
          { error: "You are not authorised to override the payment gate." },
          { status: 403 },
        );
      }
      const result = await releaseDirectOrder(id, actor, override);
      if (!result.ok) {
        return NextResponse.json(
          {
            error: "Cannot release order.",
            blockers: result.decision.blockers,
            requiresPaymentOverride: result.decision.requiresPaymentOverride,
            paymentWarning: result.decision.paymentWarning,
          },
          { status: 409 },
        );
      }
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return jsonError(e, "Action failed.", 500);
  }
}
