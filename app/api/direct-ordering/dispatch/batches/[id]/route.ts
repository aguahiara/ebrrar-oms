import { NextResponse } from "next/server";
import { guardPermission, jsonError } from "@/lib/api-auth";
import { addOrderToBatch, removeOrderFromBatch, dispatchBatch } from "@/lib/direct-dispatch-service";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/direct-ordering/dispatch/batches/[id]
//   { action: "addOrder" | "removeOrder" | "dispatch", orderId?, override?, overrideReason? }
// Protected: manage_direct_dispatch (re-checked per request).
export async function POST(request: Request, { params }: Ctx) {
  const g = await guardPermission("manage_direct_dispatch");
  if (!g.ok) return g.response;
  try {
    const { id } = await params;
    const actor = g.session.user.id;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      orderId?: string;
      override?: boolean;
      overrideReason?: string | null;
    };

    if (body.action === "addOrder" || body.action === "removeOrder") {
      if (!body.orderId) return NextResponse.json({ error: "orderId is required." }, { status: 400 });
      const res =
        body.action === "addOrder"
          ? await addOrderToBatch({ batchId: id, orderId: body.orderId, actor })
          : await removeOrderFromBatch({ batchId: id, orderId: body.orderId, actor });
      return NextResponse.json(res);
    }

    if (body.action === "dispatch") {
      const res = await dispatchBatch({
        batchId: id,
        actor,
        override: body.override ?? false,
        overrideReason: body.overrideReason ?? null,
      });
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Batch action failed.";
    const status = /another active|verified|cannot|already|only|status|required/i.test(msg) ? 409 : 400;
    return jsonError(e, msg, status);
  }
}
