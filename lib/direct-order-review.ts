// Server-only staff review service for direct customer orders. Listing, detail,
// status history, and the non-production status transitions (hold, return to
// review, reject, note). Production RELEASE lives in lib/direct-order-release.ts.
//
// Service-role only (direct_* is RLS service-role-only). Permission is enforced
// by the calling API route. Approval/operational status NEVER touches payment
// status — the two domains stay independent.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import {
  isValidFulfilmentTransition,
  type FulfilmentStatus,
  type PaymentStatus,
  type FulfilmentMethod,
} from "@/lib/direct-order-types";
import {
  DIRECT_ORDER_SOURCE_LABEL,
  REVIEW_ACTION_TARGET,
  type ReviewAction,
} from "@/lib/direct-order-review-constants";

export { DIRECT_ORDER_SOURCE_LABEL } from "@/lib/direct-order-review-constants";
export type { ReviewAction } from "@/lib/direct-order-review-constants";

export type DirectOrderListFilters = {
  serviceDate?: string | null;
  submittedFrom?: string | null;
  submittedTo?: string | null;
  fulfilmentStatus?: FulfilmentStatus | null;
  paymentStatus?: PaymentStatus | null;
  fulfilmentMethod?: FulfilmentMethod | null;
  /** 'released' → order_batch_id set; 'unreleased' → not set. */
  releaseStatus?: "released" | "unreleased" | null;
  /** Matches order_reference, customer name, or mobile. */
  search?: string | null;
  limit?: number;
};

export type DirectOrderListRow = {
  id: string;
  order_reference: string;
  submitted_at: string;
  service_day: string;
  customer_name: string;
  customer_mobile: string;
  fulfilment_method: FulfilmentMethod;
  fulfilment_status: FulfilmentStatus;
  payment_status: PaymentStatus;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  released: boolean;
  source: string;
};

export async function listDirectOrders(
  filters: DirectOrderListFilters = {},
): Promise<DirectOrderListRow[]> {
  const svc = createSupabaseServiceClient();
  let q = svc
    .from("direct_orders")
    .select(
      "id, order_reference, submitted_at, service_day, fulfilment_method, fulfilment_status, payment_status, grand_total, amount_paid, balance_due, order_batch_id, direct_customers ( full_name, mobile_normalized )",
    )
    .order("submitted_at", { ascending: false })
    .limit(filters.limit ?? 200);

  if (filters.serviceDate) q = q.eq("service_day", filters.serviceDate);
  if (filters.submittedFrom) q = q.gte("submitted_at", filters.submittedFrom);
  if (filters.submittedTo) q = q.lte("submitted_at", filters.submittedTo);
  if (filters.fulfilmentStatus) q = q.eq("fulfilment_status", filters.fulfilmentStatus);
  if (filters.paymentStatus) q = q.eq("payment_status", filters.paymentStatus);
  if (filters.fulfilmentMethod) q = q.eq("fulfilment_method", filters.fulfilmentMethod);
  if (filters.releaseStatus === "released") q = q.not("order_batch_id", "is", null);
  if (filters.releaseStatus === "unreleased") q = q.is("order_batch_id", null);

  const { data, error } = await q;
  if (error) throw new Error(`Failed to list direct orders: ${error.message}`);

  let rows = ((data ?? []) as unknown[]).map((r) => {
    const o = r as {
      id: string;
      order_reference: string;
      submitted_at: string;
      service_day: string;
      fulfilment_method: FulfilmentMethod;
      fulfilment_status: FulfilmentStatus;
      payment_status: PaymentStatus;
      grand_total: number;
      amount_paid: number;
      balance_due: number;
      order_batch_id: string | null;
      direct_customers: { full_name: string; mobile_normalized: string } | { full_name: string; mobile_normalized: string }[] | null;
    };
    const cust = Array.isArray(o.direct_customers) ? o.direct_customers[0] : o.direct_customers;
    return {
      id: o.id,
      order_reference: o.order_reference,
      submitted_at: o.submitted_at,
      service_day: o.service_day,
      customer_name: cust?.full_name ?? "—",
      customer_mobile: cust?.mobile_normalized ?? "—",
      fulfilment_method: o.fulfilment_method,
      fulfilment_status: o.fulfilment_status,
      payment_status: o.payment_status,
      grand_total: Number(o.grand_total),
      amount_paid: Number(o.amount_paid),
      balance_due: Number(o.balance_due),
      released: o.order_batch_id != null,
      source: DIRECT_ORDER_SOURCE_LABEL,
    } satisfies DirectOrderListRow;
  });

  // Free-text search (reference / name / mobile) applied in-memory over the page.
  const term = filters.search?.trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (r) =>
        r.order_reference.toLowerCase().includes(term) ||
        r.customer_name.toLowerCase().includes(term) ||
        r.customer_mobile.toLowerCase().includes(term),
    );
  }
  return rows;
}

export type DirectOrderDetail = {
  order: Record<string, unknown>;
  customer: { full_name: string; mobile_normalized: string; email: string | null } | null;
  items: Array<Record<string, unknown>>;
  components: Array<Record<string, unknown>>;
  delivery: Record<string, unknown> | null;
  history: Array<Record<string, unknown>>;
  source: string;
};

export async function getDirectOrderDetail(id: string): Promise<DirectOrderDetail | null> {
  const svc = createSupabaseServiceClient();
  const { data: order, error } = await svc
    .from("direct_orders")
    .select("*, direct_customers ( full_name, mobile_normalized, email )")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load direct order: ${error.message}`);
  if (!order) return null;

  const [{ data: items }, { data: components }, { data: delivery }, { data: history }] =
    await Promise.all([
      svc.from("direct_order_items").select("*").eq("direct_order_id", id).eq("is_current", true).order("sort_order"),
      svc.from("direct_order_item_components").select("*").eq("direct_order_id", id).order("sort_order"),
      svc.from("direct_order_deliveries").select("*").eq("direct_order_id", id).maybeSingle(),
      svc.from("direct_order_status_history").select("*").eq("direct_order_id", id).order("changed_at", { ascending: false }),
    ]);

  const o = order as Record<string, unknown> & {
    direct_customers?: { full_name: string; mobile_normalized: string; email: string | null } | { full_name: string; mobile_normalized: string; email: string | null }[] | null;
  };
  const cust = Array.isArray(o.direct_customers) ? o.direct_customers[0] : o.direct_customers;
  delete o.direct_customers;

  return {
    order: o,
    customer: cust ?? null,
    items: (items ?? []) as Array<Record<string, unknown>>,
    components: (components ?? []) as Array<Record<string, unknown>>,
    delivery: (delivery as Record<string, unknown> | null) ?? null,
    history: (history ?? []) as Array<Record<string, unknown>>,
    source: DIRECT_ORDER_SOURCE_LABEL,
  };
}

// ─── Non-production status transitions ────────────────────────────────────────

export type TransitionResult =
  | { ok: true; from: FulfilmentStatus; to: FulfilmentStatus }
  | { ok: false; message: string };

/**
 * Apply a hold / return-to-review / reject transition. Validated against the
 * pure FULFILMENT_TRANSITIONS machine and guarded by an optimistic
 * status-equals condition so concurrent transitions cannot both win. Never
 * touches payment status. Cannot transition an already-released order (the
 * machine forbids it from approved_for_production onward).
 */
export async function transitionDirectOrder(
  id: string,
  action: ReviewAction,
  actorId: string,
  note?: string | null,
): Promise<TransitionResult> {
  const svc = createSupabaseServiceClient();
  const { data: order } = await svc
    .from("direct_orders")
    .select("fulfilment_status, order_batch_id")
    .eq("id", id)
    .maybeSingle();
  if (!order) return { ok: false, message: "Order not found." };

  const from = (order as { fulfilment_status: FulfilmentStatus }).fulfilment_status;
  const to = REVIEW_ACTION_TARGET[action];

  if ((order as { order_batch_id: string | null }).order_batch_id) {
    return { ok: false, message: "Order is already released to production and cannot be changed here." };
  }
  if (!isValidFulfilmentTransition(from, to)) {
    return { ok: false, message: `Cannot ${action} an order in status "${from}".` };
  }

  const { error: updErr, count } = await svc
    .from("direct_orders")
    .update({ fulfilment_status: to, updated_at: new Date().toISOString(), updated_by: actorId }, { count: "exact" })
    .eq("id", id)
    .eq("fulfilment_status", from);
  if (updErr) throw new Error(updErr.message);
  if (!count) return { ok: false, message: "Order changed concurrently — please refresh." };

  const { error: histErr } = await svc.from("direct_order_status_history").insert({
    direct_order_id: id,
    status_domain: "fulfilment",
    from_status: from,
    to_status: to,
    reason: action,
    notes: note ?? null,
    changed_by: actorId,
  });
  if (histErr) throw new Error(histErr.message);

  return { ok: true, from, to };
}

/** Append an internal review note (status_history, no status change). */
export async function addDirectOrderNote(
  id: string,
  note: string,
  actorId: string,
): Promise<void> {
  const svc = createSupabaseServiceClient();
  const { data: order } = await svc
    .from("direct_orders")
    .select("fulfilment_status")
    .eq("id", id)
    .maybeSingle();
  if (!order) throw new Error("Order not found.");
  const status = (order as { fulfilment_status: FulfilmentStatus }).fulfilment_status;
  const { error } = await svc.from("direct_order_status_history").insert({
    direct_order_id: id,
    status_domain: "fulfilment",
    from_status: status,
    to_status: status,
    reason: "note",
    notes: note,
    changed_by: actorId,
  });
  if (error) throw new Error(error.message);
}
