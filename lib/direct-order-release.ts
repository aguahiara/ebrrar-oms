// Server-only production-release orchestration for direct orders.
//
// Loads the immutable submitted snapshot (items + components), gathers the
// release preconditions, runs the PURE tested planner (lib/combos.ts
// planExplosion), and — only when nothing blocks — persists the plan through the
// single atomic, idempotent, lock-guarded RPC release_direct_order (migration
// 043). The RPC re-checks the race-sensitive preconditions under its row lock,
// so a Draft profile / already-exploded / concurrent release can never slip
// through even if the pre-check raced.
//
// Uses the SERVICE-ROLE client (the direct_* family is RLS service-role-only);
// permission is enforced by the calling API route, never here.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { planExplosion, validateExplosionPlan, type ExplosionInput } from "@/lib/combos";
import {
  evaluateReleasePreconditions,
  type ReleaseDecision,
} from "@/lib/direct-order-release-preconditions";
import type { PortionProfileStatus } from "@/lib/ordering-link-readiness";
import type { ComponentType, OperationalTreatment, ItemType } from "@/lib/direct-order-types";

export type ReleaseResult =
  | {
      ok: true;
      alreadyReleased: boolean;
      orderBatchId: string;
      orderLineCount: number;
      proteinLineCount: number;
    }
  | { ok: false; decision: ReleaseDecision };

type ItemRow = { id: string; item_type: ItemType; quantity: number };
type ComponentRow = {
  id: string;
  direct_order_item_id: string;
  component_type: ComponentType;
  operational_treatment: OperationalTreatment;
  name_snapshot: string;
  menu_item_id: string | null;
  menu_component_id: string | null;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
};

/** Effective Direct Customers portion-profile status: Active wins, else newest. */
async function portionProfileStatusFor(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  customerId: string,
): Promise<PortionProfileStatus> {
  const { data } = await svc
    .from("portion_profiles")
    .select("status")
    .eq("customer_id", customerId);
  const rows = (data ?? []) as Array<{ status: string }>;
  if (rows.length === 0) return "None";
  if (rows.some((r) => r.status === "Active")) return "Active";
  const first = rows[0].status;
  if (first === "Draft" || first === "Superseded" || first === "Inactive") return first;
  return "None";
}

/**
 * Gather facts + evaluate release preconditions for a direct order (no writes).
 * Exposed so the review UI/API can show blockers before attempting release.
 */
export async function evaluateDirectOrderRelease(
  orderId: string,
  override?: { provided: boolean; reason: string | null },
): Promise<{
  decision: ReleaseDecision;
  input: ExplosionInput | null;
}> {
  const svc = createSupabaseServiceClient();

  const { data: order } = await svc
    .from("direct_orders")
    .select("id, fulfilment_status, exploded_at, order_batch_id, payment_status")
    .eq("id", orderId)
    .maybeSingle();

  if (!order) {
    return {
      decision: evaluateReleasePreconditions({
        orderExists: false,
        alreadyExploded: false,
        fulfilmentStatus: "submitted",
        hasCurrentItems: false,
        systemCustomerExists: false,
        portionProfileStatus: "None",
        unmappedComponents: [],
      }),
      input: null,
    };
  }

  const [{ data: items }, { data: comps }, { data: sysCustomer }] = await Promise.all([
    svc
      .from("direct_order_items")
      .select("id, item_type, quantity")
      .eq("direct_order_id", orderId)
      .eq("is_current", true)
      .order("sort_order"),
    svc
      .from("direct_order_item_components")
      .select(
        "id, direct_order_item_id, component_type, operational_treatment, name_snapshot, menu_item_id, menu_component_id, quantity, cut, size, subtype",
      )
      .eq("direct_order_id", orderId)
      .order("sort_order"),
    svc
      .from("customer")
      .select("id")
      .eq("is_system_customer", true)
      .eq("display_name", "Direct Customers")
      .maybeSingle(),
  ]);

  const itemRows = (items ?? []) as ItemRow[];
  const compRows = (comps ?? []) as ComponentRow[];
  const systemCustomerId = (sysCustomer as { id: string } | null)?.id ?? null;

  // Production-counted menu_component sides that lack a meal-category mapping.
  const sideComponentIds = compRows
    .filter(
      (c) =>
        c.operational_treatment !== "addon_summary" &&
        c.menu_component_id != null,
    )
    .map((c) => c.menu_component_id as string);
  let unmappedComponents: string[] = [];
  if (sideComponentIds.length > 0) {
    const { data: mc } = await svc
      .from("menu_components")
      .select("id, name, meal_category_id")
      .in("id", [...new Set(sideComponentIds)]);
    const unmappedIds = new Set(
      ((mc ?? []) as Array<{ id: string; name: string; meal_category_id: string | null }>)
        .filter((m) => m.meal_category_id == null)
        .map((m) => m.id),
    );
    unmappedComponents = [
      ...new Set(
        compRows
          .filter((c) => c.menu_component_id && unmappedIds.has(c.menu_component_id))
          .map((c) => c.name_snapshot),
      ),
    ];
  }

  const portionProfileStatus = systemCustomerId
    ? await portionProfileStatusFor(svc, systemCustomerId)
    : "None";

  const decision = evaluateReleasePreconditions({
    orderExists: true,
    alreadyExploded: order.exploded_at != null || order.order_batch_id != null,
    fulfilmentStatus: order.fulfilment_status,
    hasCurrentItems: itemRows.length > 0,
    systemCustomerExists: systemCustomerId != null,
    portionProfileStatus,
    unmappedComponents,
    paymentStatus: (order as { payment_status?: import("@/lib/direct-order-types").PaymentStatus }).payment_status,
    paymentOverrideProvided: override?.provided ?? false,
    paymentOverrideReason: override?.reason ?? null,
  });

  // Build the planner input (components grouped under their item).
  const byItem = new Map<string, ComponentRow[]>();
  for (const c of compRows) {
    const list = byItem.get(c.direct_order_item_id) ?? [];
    list.push(c);
    byItem.set(c.direct_order_item_id, list);
  }
  const input: ExplosionInput = {
    directOrderId: orderId,
    items: itemRows.map((it) => ({
      id: it.id,
      item_type: it.item_type,
      quantity: it.quantity,
      components: (byItem.get(it.id) ?? []).map((c) => ({
        id: c.id,
        component_type: c.component_type,
        operational_treatment: c.operational_treatment,
        name_snapshot: c.name_snapshot,
        menu_item_id: c.menu_item_id,
        menu_component_id: c.menu_component_id,
        quantity: c.quantity,
        cut: c.cut,
        size: c.size,
        subtype: c.subtype,
      })),
    })),
  };

  return { decision, input };
}

/**
 * Approve & release a direct order to production. Idempotent: a repeat call on an
 * already-exploded order returns the original batch. Returns the blockers when a
 * precondition fails (e.g. Draft portion profile).
 */
export async function releaseDirectOrder(
  orderId: string,
  actorId: string,
  override?: { provided: boolean; reason: string | null },
): Promise<ReleaseResult> {
  const { decision, input } = await evaluateDirectOrderRelease(orderId, override);

  if (decision.alreadyReleased) {
    // Fetch the existing batch to return a stable idempotent result.
    const svc = createSupabaseServiceClient();
    const { data } = await svc
      .from("direct_orders")
      .select("order_batch_id")
      .eq("id", orderId)
      .maybeSingle();
    const batchId = (data as { order_batch_id: string | null } | null)?.order_batch_id ?? "";
    const [{ count: lineCount }, { data: batchLines }] = await Promise.all([
      svc.from("order_line").select("id", { count: "exact", head: true }).eq("order_batch_id", batchId),
      svc.from("order_line").select("id").eq("order_batch_id", batchId),
    ]);
    const lineIds = ((batchLines ?? []) as Array<{ id: string }>).map((l) => l.id);
    let proteinLineCount = 0;
    if (lineIds.length > 0) {
      const { count } = await svc
        .from("order_protein_lines")
        .select("id", { count: "exact", head: true })
        .in("order_line_id", lineIds);
      proteinLineCount = count ?? 0;
    }
    return {
      ok: true,
      alreadyReleased: true,
      orderBatchId: batchId,
      orderLineCount: lineCount ?? 0,
      proteinLineCount,
    };
  }

  if (!decision.canRelease || !input) {
    return { ok: false, decision };
  }

  const plan = planExplosion(input);
  const check = validateExplosionPlan(input, plan);
  if (!check.ok) {
    return {
      ok: false,
      decision: {
        ...decision,
        canRelease: false,
        blockers: [
          ...decision.blockers,
          "Order snapshot could not be exploded safely (component mapping inconsistency).",
        ],
      },
    };
  }

  const svc = createSupabaseServiceClient();
  const { data, error } = await svc.rpc("release_direct_order", {
    p_direct_order_id: orderId,
    p_plan: plan,
    p_actor: actorId,
    p_payment_override: override?.provided ?? false,
    p_override_reason: override?.reason ?? null,
  });
  if (error) throw new Error(error.message);

  const result = data as {
    order_batch_id: string;
    already_released: boolean;
    order_line_count: number;
    protein_line_count: number;
  };
  return {
    ok: true,
    alreadyReleased: result.already_released,
    orderBatchId: result.order_batch_id,
    orderLineCount: result.order_line_count,
    proteinLineCount: result.protein_line_count,
  };
}
