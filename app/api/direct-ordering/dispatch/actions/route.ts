import { NextResponse } from "next/server";
import { guardAnyPermission, jsonError } from "@/lib/api-auth";
import { hasPermission, type Permission } from "@/lib/permissions";
import {
  transitionPackaging,
  assignDelivery,
  markDelivered,
  markDeliveryFailed,
  markPickupReady,
  markPickupCollected,
} from "@/lib/direct-dispatch-service";
import type { PackagingStatus } from "@/lib/direct-dispatch-status";

type Body = {
  action?: string;
  orderId?: string;
  to?: string;
  note?: string | null;
  packageCount?: number | null;
  driverId?: string | null;
  vehicleId?: string | null;
  recipient?: string | null;
  reason?: string | null;
};

// Per-action permission (re-checked server-side on EVERY mutation). The browser
// never calls the RPCs directly — everything flows through this guarded route.
const ACTION_PERMISSION: Record<string, Permission> = {
  packaging: "manage_direct_packaging",
  assign: "assign_direct_delivery",
  delivered: "confirm_direct_delivery",
  failed: "confirm_direct_delivery",
  pickupReady: "manage_direct_dispatch",
  pickupCollected: "confirm_direct_delivery",
};

const PACKAGING_TARGETS = new Set<PackagingStatus>([
  "in_preparation",
  "packed",
  "verified",
  "ready_for_dispatch",
  "handed_over",
]);

export async function POST(request: Request) {
  // Any packaging/dispatch actor may reach the route; the specific action then
  // requires its own permission below.
  const g = await guardAnyPermission([
    "manage_direct_packaging",
    "assign_direct_delivery",
    "confirm_direct_delivery",
    "manage_direct_dispatch",
  ]);
  if (!g.ok) return g.response;

  try {
    const body = (await request.json().catch(() => ({}))) as Body;
    const action = body.action ?? "";
    const orderId = body.orderId;
    const actor = g.session.user.id;

    const required = ACTION_PERMISSION[action];
    if (!required) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    if (!hasPermission(g.session.selectedRole.role, required)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!orderId) return NextResponse.json({ error: "orderId is required." }, { status: 400 });

    switch (action) {
      case "packaging": {
        const to = body.to as PackagingStatus;
        if (!PACKAGING_TARGETS.has(to)) {
          return NextResponse.json({ error: "Invalid packaging target." }, { status: 400 });
        }
        const res = await transitionPackaging({
          orderId,
          to,
          actor,
          note: body.note ?? null,
          packageCount: body.packageCount ?? null,
        });
        return NextResponse.json(res);
      }
      case "assign": {
        if (!body.driverId) return NextResponse.json({ error: "driverId is required." }, { status: 400 });
        const res = await assignDelivery({
          orderId,
          driverId: body.driverId,
          vehicleId: body.vehicleId ?? null,
          actor,
        });
        return NextResponse.json(res);
      }
      case "delivered": {
        const res = await markDelivered({ orderId, actor, recipient: body.recipient ?? null, note: body.note ?? null });
        return NextResponse.json(res);
      }
      case "failed": {
        const reason = (body.reason ?? "").trim();
        if (!reason) return NextResponse.json({ error: "A failure reason is required." }, { status: 400 });
        const res = await markDeliveryFailed({ orderId, actor, reason });
        return NextResponse.json(res);
      }
      case "pickupReady": {
        const res = await markPickupReady({ orderId, actor });
        return NextResponse.json(res);
      }
      case "pickupCollected": {
        const res = await markPickupCollected({
          orderId,
          actor,
          recipient: body.recipient ?? null,
          note: body.note ?? null,
        });
        return NextResponse.json(res);
      }
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    // RPC check_violations surface as staff-friendly 409s; other errors 400.
    const msg = e instanceof Error ? e.message : "Action failed.";
    const status = /transition|verified|reason|cannot|already|only|status/i.test(msg) ? 409 : 400;
    return jsonError(e, msg, status);
  }
}
