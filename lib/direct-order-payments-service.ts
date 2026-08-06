// Server-only payment administration service for direct orders (Activity 8A).
// All money mutations go through the trusted transactional RPCs (migration 045);
// the browser never touches direct_order_payments or the RPCs directly.
// Service-role client — permission is enforced by the calling API route.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { paymentMethodLabel } from "@/lib/direct-order-payments";
import type { PaymentStatus, FulfilmentMethod } from "@/lib/direct-order-types";

export type RecordPaymentInput = {
  directOrderId: string;
  amount: number;
  paymentMethod: string;
  paymentDate?: string | null;
  reference?: string | null;
  payerName?: string | null;
  receivingAccount?: string | null;
  notes?: string | null;
  evidenceRef?: string | null;
  idempotencyKey?: string | null;
};

export type PaymentResult =
  | {
      ok: true;
      paymentId?: string;
      reversalId?: string;
      idempotent?: boolean;
      amountPaid: number;
      balanceDue: number;
      paymentStatus: PaymentStatus;
    }
  | { ok: false; error: string };

/** Record a manual payment via the atomic, idempotent RPC. */
export async function recordDirectPayment(
  input: RecordPaymentInput,
  actorId: string,
): Promise<PaymentResult> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc.rpc("record_direct_payment", {
    p: {
      direct_order_id: input.directOrderId,
      amount: input.amount,
      payment_method: input.paymentMethod,
      payment_date: input.paymentDate ?? null,
      reference: input.reference ?? null,
      payer_name: input.payerName ?? null,
      receiving_account: input.receivingAccount ?? null,
      notes: input.notes ?? null,
      evidence_ref: input.evidenceRef ?? null,
      idempotency_key: input.idempotencyKey ?? null,
      recorded_by: actorId,
    },
  });
  if (error) return { ok: false, error: friendly(error.message) };
  const d = data as { payment_id: string; idempotent: boolean; amount_paid: number; balance_due: number; payment_status: PaymentStatus };
  return {
    ok: true,
    paymentId: d.payment_id,
    idempotent: d.idempotent,
    amountPaid: Number(d.amount_paid),
    balanceDue: Number(d.balance_due),
    paymentStatus: d.payment_status,
  };
}

/** Reverse a payment via an immutable linked reversal row (reason mandatory). */
export async function reverseDirectPayment(
  paymentId: string,
  reason: string,
  actorId: string,
): Promise<PaymentResult> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc.rpc("reverse_direct_payment", {
    p_payment_id: paymentId,
    p_reason: reason,
    p_actor: actorId,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  const d = data as { reversal_id: string; amount_paid: number; balance_due: number; payment_status: PaymentStatus };
  return {
    ok: true,
    reversalId: d.reversal_id,
    amountPaid: Number(d.amount_paid),
    balanceDue: Number(d.balance_due),
    paymentStatus: d.payment_status,
  };
}

export type LedgerEntry = {
  id: string;
  txn_type: string;
  amount: number;
  currency: string;
  payment_date: string;
  payment_method: string;
  payment_method_label: string;
  reference: string | null;
  payer_name: string | null;
  receiving_account: string | null;
  notes: string | null;
  reverses_payment_id: string | null;
  reversed: boolean;
  recorded_by: string | null;
  recorded_at: string;
};

/** The immutable ledger for one order, newest first, with reversed flags. */
export async function getPaymentLedger(orderId: string): Promise<LedgerEntry[]> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc
    .from("direct_order_payments")
    .select("*")
    .eq("direct_order_id", orderId)
    .order("recorded_at", { ascending: false });
  if (error) throw new Error(`Failed to load payment ledger: ${error.message}`);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const reversedIds = new Set(
    rows.filter((r) => r.txn_type === "reversal" && r.reverses_payment_id).map((r) => r.reverses_payment_id as string),
  );
  return rows.map((r) => ({
    id: r.id as string,
    txn_type: r.txn_type as string,
    amount: Number(r.amount),
    currency: r.currency as string,
    payment_date: r.payment_date as string,
    payment_method: r.payment_method as string,
    payment_method_label: paymentMethodLabel(r.payment_method as string),
    reference: (r.reference as string | null) ?? null,
    payer_name: (r.payer_name as string | null) ?? null,
    receiving_account: (r.receiving_account as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    reverses_payment_id: (r.reverses_payment_id as string | null) ?? null,
    reversed: reversedIds.has(r.id as string),
    recorded_by: (r.recorded_by as string | null) ?? null,
    recorded_at: r.recorded_at as string,
  }));
}

// ─── Reconciliation ───────────────────────────────────────────────────────────

export type ReconciliationFilters = {
  paymentStatus?: PaymentStatus | null;
  paymentDateFrom?: string | null;
  paymentDateTo?: string | null;
  method?: string | null;
  outstandingOnly?: boolean | null;
  releaseStatus?: "released" | "unreleased" | null;
  search?: string | null;
  limit?: number;
};

export type ReconciliationRowView = {
  id: string;
  order_reference: string;
  customer_name: string;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  payment_status: PaymentStatus;
  latest_method: string | null;
  latest_reference: string | null;
  latest_payment_date: string | null;
  released: boolean;
  fulfilment_method: FulfilmentMethod;
};

export async function getReconciliation(
  filters: ReconciliationFilters = {},
): Promise<ReconciliationRowView[]> {
  const svc = createSupabaseServiceClient();
  let q = svc
    .from("direct_orders")
    .select(
      "id, order_reference, grand_total, amount_paid, balance_due, payment_status, fulfilment_method, order_batch_id, direct_customers ( full_name, mobile_normalized )",
    )
    .order("submitted_at", { ascending: false })
    .limit(filters.limit ?? 300);

  if (filters.paymentStatus) q = q.eq("payment_status", filters.paymentStatus);
  if (filters.outstandingOnly) q = q.gt("balance_due", 0);
  if (filters.releaseStatus === "released") q = q.not("order_batch_id", "is", null);
  if (filters.releaseStatus === "unreleased") q = q.is("order_batch_id", null);

  const { data, error } = await q;
  if (error) throw new Error(`Failed to load reconciliation: ${error.message}`);
  const orders = (data ?? []) as Array<Record<string, unknown>>;
  if (orders.length === 0) return [];

  // Latest payment (method/reference/date) per order, honouring method/date filters.
  const ids = orders.map((o) => o.id as string);
  let pq = svc
    .from("direct_order_payments")
    .select("direct_order_id, payment_method, reference, payment_date, recorded_at, txn_type")
    .eq("txn_type", "payment")
    .in("direct_order_id", ids)
    .order("recorded_at", { ascending: false });
  if (filters.method) pq = pq.eq("payment_method", filters.method);
  if (filters.paymentDateFrom) pq = pq.gte("payment_date", filters.paymentDateFrom);
  if (filters.paymentDateTo) pq = pq.lte("payment_date", filters.paymentDateTo);
  const { data: pays } = await pq;
  const latest = new Map<string, { payment_method: string; reference: string | null; payment_date: string }>();
  for (const p of (pays ?? []) as Array<Record<string, unknown>>) {
    const oid = p.direct_order_id as string;
    if (!latest.has(oid)) {
      latest.set(oid, {
        payment_method: p.payment_method as string,
        reference: (p.reference as string | null) ?? null,
        payment_date: p.payment_date as string,
      });
    }
  }

  let rows: ReconciliationRowView[] = orders.map((o) => {
    const cust = Array.isArray(o.direct_customers) ? o.direct_customers[0] : o.direct_customers;
    const l = latest.get(o.id as string);
    return {
      id: o.id as string,
      order_reference: o.order_reference as string,
      customer_name: (cust as { full_name?: string } | null)?.full_name ?? "—",
      grand_total: Number(o.grand_total),
      amount_paid: Number(o.amount_paid),
      balance_due: Number(o.balance_due),
      payment_status: o.payment_status as PaymentStatus,
      latest_method: l ? paymentMethodLabel(l.payment_method) : null,
      latest_reference: l?.reference ?? null,
      latest_payment_date: l?.payment_date ?? null,
      released: o.order_batch_id != null,
      fulfilment_method: o.fulfilment_method as FulfilmentMethod,
    };
  });

  // When filtering by method/date, keep only orders that have a matching payment.
  if (filters.method || filters.paymentDateFrom || filters.paymentDateTo) {
    rows = rows.filter((r) => latest.has(r.id));
  }
  const term = filters.search?.trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (r) =>
        r.order_reference.toLowerCase().includes(term) ||
        r.customer_name.toLowerCase().includes(term) ||
        (r.latest_reference ?? "").toLowerCase().includes(term),
    );
  }
  return rows;
}

/** Map raw RPC/DB error text to a public-safe, staff-friendly message. */
function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("exceeds the outstanding")) return message.replace(/^.*?exceeds/i, "Payment exceeds");
  if (m.includes("already exists on this order")) return "A payment with that reference already exists on this order.";
  if (m.includes("already been reversed")) return "This payment has already been reversed.";
  if (m.includes("reversal reason is required")) return "A reversal reason is required.";
  if (m.includes("greater than zero")) return "Payment amount must be greater than zero.";
  if (m.includes("only a payment may be reversed")) return "Only an original payment can be reversed.";
  if (m.includes("order not found") || m.includes("payment not found")) return "Record not found.";
  return "The payment could not be processed. Please review and try again.";
}
