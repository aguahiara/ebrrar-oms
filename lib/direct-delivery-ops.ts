// Server-only orchestration for Activity 8C: driver/vehicle administration,
// driver run sheets, delivery sequencing, structured delivery exceptions +
// resolution, controlled re-dispatch, and pay-on-delivery collection.
//
// Thin wrappers over the migration-047 SECURITY DEFINER RPCs (single atomic,
// lock-guarded, idempotent DB transactions) plus read builders for the run sheet
// and collection reconciliation. Uses the SERVICE-ROLE client (direct_* is
// service-role-only); permission is enforced by the calling API route, never
// here. Collection flows through the Activity 8A ledger — this layer never
// writes amount_paid/payment_status and never reverses a payment.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { normaliseMobile } from "@/lib/mobile-normalisation";
import type { CollectionMethod, ExceptionCategory, ResolutionOutcome } from "@/lib/direct-dispatch-status";

type Svc = ReturnType<typeof createSupabaseServiceClient>;

function friendly(message: string): Error {
  return new Error(message.replace(/^ERROR:\s*/i, "").trim() || "Operation failed.");
}
async function rpc<T>(svc: Svc, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await svc.rpc(fn, args);
  if (error) throw friendly(error.message);
  return data as T;
}

// ─── Driver administration (Part B) ───────────────────────────────────────────

export async function updateDriver(input: {
  id: string;
  name?: string;
  mobile?: string | null;
  staffUserId?: string | null;
  actor: string;
}): Promise<void> {
  const svc = createSupabaseServiceClient();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: input.actor };
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw friendly("Driver name is required.");
    patch.name = name;
  }
  if (input.mobile !== undefined) {
    const mobile = input.mobile?.trim() || null;
    patch.mobile = mobile;
    if (mobile) {
      const norm = normaliseMobile(mobile);
      patch.mobile_normalized = norm.ok ? norm.normalized : null;
    } else {
      patch.mobile_normalized = null;
    }
  }
  if (input.staffUserId !== undefined) patch.staff_user_id = input.staffUserId;
  const { error } = await svc.from("direct_drivers").update(patch).eq("id", input.id);
  if (error) throw friendly(error.message);
}

/** Activate/deactivate — never hard-delete a referenced driver (Part B.7/B.8). */
export async function setDriverActive(id: string, active: boolean, actor: string): Promise<void> {
  const svc = createSupabaseServiceClient();
  const { error } = await svc
    .from("direct_drivers")
    .update({ active, updated_at: new Date().toISOString(), updated_by: actor })
    .eq("id", id);
  if (error) throw friendly(error.message);
}

// ─── Vehicle administration (Part C) ──────────────────────────────────────────

export async function updateVehicle(input: {
  id: string;
  registrationNumber?: string;
  description?: string | null;
  actor: string;
}): Promise<void> {
  const svc = createSupabaseServiceClient();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: input.actor };
  if (input.registrationNumber !== undefined) {
    const reg = input.registrationNumber.trim();
    if (!reg) throw friendly("Registration number is required.");
    patch.registration_number = reg;
  }
  if (input.description !== undefined) patch.description = input.description?.trim() || null;
  const { error } = await svc.from("direct_vehicles").update(patch).eq("id", input.id);
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw friendly("A vehicle with that registration already exists.");
    throw friendly(error.message);
  }
}

export async function setVehicleActive(id: string, active: boolean, actor: string): Promise<void> {
  const svc = createSupabaseServiceClient();
  const { error } = await svc
    .from("direct_vehicles")
    .update({ active, updated_at: new Date().toISOString(), updated_by: actor })
    .eq("id", id);
  if (error) throw friendly(error.message);
}

// ─── Sequencing (Part E) ──────────────────────────────────────────────────────

export async function resequenceBatch(batchId: string, orderedOrderIds: string[], actor: string) {
  const svc = createSupabaseServiceClient();
  return rpc(svc, "direct_resequence_batch", {
    p_batch_id: batchId,
    p_order_ids: orderedOrderIds,
    p_actor: actor,
  });
}

// ─── Exceptions (Part F/G) ────────────────────────────────────────────────────

export async function recordDeliveryFailure(input: {
  orderId: string;
  actor: string;
  category: ExceptionCategory;
  reason: string;
  details?: string | null;
  nextActionDate?: string | null;
  eligibleForRedispatch?: boolean;
  managementReviewRequired?: boolean;
  idempotencyKey?: string | null;
}): Promise<{ exception_id: string; dispatch_status: string; idempotent: boolean }> {
  const svc = createSupabaseServiceClient();
  return rpc(svc, "direct_record_delivery_failure", {
    p: {
      direct_order_id: input.orderId,
      actor: input.actor,
      category: input.category,
      reason: input.reason,
      details: input.details ?? null,
      next_action_date: input.nextActionDate ?? null,
      eligible_for_redispatch: input.eligibleForRedispatch ?? true,
      management_review_required: input.managementReviewRequired ?? false,
      idempotency_key: input.idempotencyKey ?? null,
    },
  });
}

export async function resolveException(input: {
  exceptionId: string;
  outcome: ResolutionOutcome;
  reason: string;
  actor: string;
}) {
  const svc = createSupabaseServiceClient();
  return rpc(svc, "direct_resolve_exception", {
    p_exception_id: input.exceptionId,
    p_outcome: input.outcome,
    p_reason: input.reason,
    p_actor: input.actor,
  });
}

export type ExceptionRow = {
  id: string;
  orderId: string;
  orderReference: string;
  customerName: string;
  category: string;
  details: string | null;
  status: string;
  eligibleForRedispatch: boolean;
  managementReviewRequired: boolean;
  nextActionDate: string | null;
  resolutionOutcome: string | null;
  resolutionReason: string | null;
  createdAt: string;
  resolvedAt: string | null;
  dispatchStatus: string;
};

export async function listExceptions(serviceDay: string, openOnly = false): Promise<ExceptionRow[]> {
  const svc = createSupabaseServiceClient();
  // Exceptions for orders on this service day.
  const { data: orders } = await svc
    .from("direct_orders")
    .select("id, order_reference, direct_customer_id")
    .eq("service_day", serviceDay);
  const orderIds = ((orders ?? []) as Array<{ id: string }>).map((o) => o.id);
  if (orderIds.length === 0) return [];

  let q = svc
    .from("direct_delivery_exceptions")
    .select(
      "id, direct_order_id, category, details, status, eligible_for_redispatch, management_review_required, next_action_date, resolution_outcome, resolution_reason, created_at, resolved_at",
    )
    .in("direct_order_id", orderIds)
    .order("created_at", { ascending: false });
  if (openOnly) q = q.eq("status", "open");
  const { data: excs, error } = await q;
  if (error) throw friendly(error.message);

  const orderById = new Map(
    ((orders ?? []) as Array<{ id: string; order_reference: string; direct_customer_id: string }>).map((o) => [o.id, o]),
  );
  const custIds = [...new Set([...orderById.values()].map((o) => o.direct_customer_id))];
  const { data: custs } = await svc.from("direct_customers").select("id, full_name").in("id", custIds);
  const custById = new Map(((custs ?? []) as Array<{ id: string; full_name: string }>).map((c) => [c.id, c.full_name]));

  const excOrderIds = [...new Set(((excs ?? []) as Array<{ direct_order_id: string }>).map((e) => e.direct_order_id))];
  const { data: dels } = await svc
    .from("direct_order_deliveries")
    .select("direct_order_id, dispatch_status")
    .in("direct_order_id", excOrderIds.length ? excOrderIds : ["00000000-0000-0000-0000-000000000000"]);
  const dispByOrder = new Map(
    ((dels ?? []) as Array<{ direct_order_id: string; dispatch_status: string }>).map((d) => [d.direct_order_id, d.dispatch_status]),
  );

  return ((excs ?? []) as Array<Record<string, unknown>>).map((e) => {
    const o = orderById.get(e.direct_order_id as string);
    return {
      id: e.id as string,
      orderId: e.direct_order_id as string,
      orderReference: o?.order_reference ?? "—",
      customerName: o ? custById.get(o.direct_customer_id) ?? "Direct Customer" : "Direct Customer",
      category: e.category as string,
      details: (e.details as string | null) ?? null,
      status: e.status as string,
      eligibleForRedispatch: e.eligible_for_redispatch as boolean,
      managementReviewRequired: e.management_review_required as boolean,
      nextActionDate: (e.next_action_date as string | null) ?? null,
      resolutionOutcome: (e.resolution_outcome as string | null) ?? null,
      resolutionReason: (e.resolution_reason as string | null) ?? null,
      createdAt: e.created_at as string,
      resolvedAt: (e.resolved_at as string | null) ?? null,
      dispatchStatus: dispByOrder.get(e.direct_order_id as string) ?? "—",
    };
  });
}

// ─── Re-dispatch (Part H) ─────────────────────────────────────────────────────

export async function redispatchOrder(input: {
  orderId: string;
  newBatchId: string;
  actor: string;
  driverId?: string | null;
  vehicleId?: string | null;
}) {
  const svc = createSupabaseServiceClient();
  return rpc(svc, "direct_redispatch_order", {
    p_order_id: input.orderId,
    p_new_batch_id: input.newBatchId,
    p_actor: input.actor,
    p_driver_id: input.driverId ?? null,
    p_vehicle_id: input.vehicleId ?? null,
  });
}

// ─── Pay-on-delivery collection (Part I) ──────────────────────────────────────

export async function recordDeliveryCollection(input: {
  orderId: string;
  amount: number;
  method: CollectionMethod;
  reference?: string | null;
  payerName?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
  recordedBy: string;
  alsoMarkDelivered?: boolean;
  recipient?: string | null;
  deliveryNote?: string | null;
}): Promise<{ collection: unknown; delivery: unknown }> {
  const svc = createSupabaseServiceClient();
  return rpc(svc, "direct_record_delivery_collection", {
    p: {
      direct_order_id: input.orderId,
      amount: String(input.amount),
      payment_method: input.method,
      reference: input.reference ?? null,
      payer_name: input.payerName ?? null,
      notes: input.notes ?? null,
      idempotency_key: input.idempotencyKey ?? null,
      recorded_by: input.recordedBy,
      also_mark_delivered: input.alsoMarkDelivered ?? false,
      recipient: input.recipient ?? null,
      delivery_note: input.deliveryNote ?? null,
    },
  });
}

// ─── Driver run sheet (Part D) ────────────────────────────────────────────────

export type RunSheetStop = {
  sequence: number | null;
  orderId: string; // for run-sheet actions; never printed
  orderReference: string;
  customerName: string;
  mobile: string;
  address: string | null;
  deliveryInstructions: string | null;
  packageCount: number | null;
  itemSummary: string[];
  paymentStatus: string;
  amountToCollect: number;
  dispatchStatus: string;
  recipientName: string | null;
  exceptionNote: string | null;
};

export type RunSheet = {
  batchReference: string;
  serviceDate: string;
  driverName: string | null;
  vehicleRegistration: string | null;
  routeOrZone: string | null;
  plannedDispatchTime: string | null;
  actualDispatchTime: string | null;
  status: string;
  stops: RunSheetStop[];
};

export async function fetchRunSheet(batchId: string): Promise<RunSheet> {
  const svc = createSupabaseServiceClient();

  const { data: batch, error } = await svc
    .from("dispatch_batches")
    .select(
      "id, batch_reference, service_date, route_label, status, planned_dispatch_time, actual_dispatch_time, assigned_driver_id, assigned_vehicle_id, delivery_zone_id",
    )
    .eq("id", batchId)
    .maybeSingle();
  if (error) throw friendly(error.message);
  if (!batch) throw friendly("Dispatch batch not found.");

  const b = batch as Record<string, unknown>;
  let driverName: string | null = null;
  if (b.assigned_driver_id) {
    const { data } = await svc.from("direct_drivers").select("name").eq("id", b.assigned_driver_id as string).maybeSingle();
    driverName = (data as { name: string } | null)?.name ?? null;
  }
  let vehicleReg: string | null = null;
  if (b.assigned_vehicle_id) {
    const { data } = await svc
      .from("direct_vehicles")
      .select("registration_number")
      .eq("id", b.assigned_vehicle_id as string)
      .maybeSingle();
    vehicleReg = (data as { registration_number: string } | null)?.registration_number ?? null;
  }
  let zoneName: string | null = (b.route_label as string | null) ?? null;
  if (!zoneName && b.delivery_zone_id) {
    const { data } = await svc.from("delivery_zones").select("name").eq("id", b.delivery_zone_id as string).maybeSingle();
    zoneName = (data as { name: string } | null)?.name ?? null;
  }

  const { data: members } = await svc
    .from("dispatch_batch_orders")
    .select("direct_order_id, sequence_no")
    .eq("dispatch_batch_id", batchId)
    .eq("is_active", true);
  const rows = (members ?? []) as Array<{ direct_order_id: string; sequence_no: number | null }>;
  rows.sort((a, b2) => (a.sequence_no ?? 9999) - (b2.sequence_no ?? 9999));
  const orderIds = rows.map((r) => r.direct_order_id);
  if (orderIds.length === 0) {
    return runSheetHeader(b, driverName, vehicleReg, zoneName, []);
  }

  const [ordersRes, delsRes, itemsRes] = await Promise.all([
    svc.from("direct_orders").select("id, order_reference, direct_customer_id, payment_status, balance_due").in("id", orderIds),
    svc
      .from("direct_order_deliveries")
      .select("direct_order_id, address, delivery_instructions, package_count, dispatch_status, recipient_name, delivery_exception_reason")
      .in("direct_order_id", orderIds),
    svc.from("direct_order_items").select("direct_order_id, name_snapshot, quantity").in("direct_order_id", orderIds).eq("is_current", true).order("sort_order"),
  ]);

  const orders = (ordersRes.data ?? []) as Array<{ id: string; order_reference: string; direct_customer_id: string; payment_status: string; balance_due: number }>;
  const custIds = [...new Set(orders.map((o) => o.direct_customer_id))];
  const { data: custData } = await svc.from("direct_customers").select("id, full_name, mobile_normalized").in("id", custIds);
  const custById = new Map(((custData ?? []) as Array<{ id: string; full_name: string; mobile_normalized: string }>).map((c) => [c.id, c]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const delByOrder = new Map(((delsRes.data ?? []) as Array<Record<string, unknown>>).map((d) => [d.direct_order_id as string, d]));
  const itemsByOrder = new Map<string, string[]>();
  for (const it of (itemsRes.data ?? []) as Array<{ direct_order_id: string; name_snapshot: string; quantity: number }>) {
    const list = itemsByOrder.get(it.direct_order_id) ?? [];
    list.push(it.quantity > 1 ? `${it.name_snapshot} ×${it.quantity}` : it.name_snapshot);
    itemsByOrder.set(it.direct_order_id, list);
  }

  const stops: RunSheetStop[] = rows.map((r) => {
    const o = orderById.get(r.direct_order_id);
    const d = delByOrder.get(r.direct_order_id);
    const cust = o ? custById.get(o.direct_customer_id) : undefined;
    const balance = Number(o?.balance_due ?? 0) || 0;
    const collectable = o?.payment_status !== "paid" && o?.payment_status !== "waived" && balance > 0;
    return {
      sequence: r.sequence_no,
      orderId: r.direct_order_id,
      orderReference: o?.order_reference ?? "—",
      customerName: cust?.full_name ?? "Direct Customer",
      mobile: cust?.mobile_normalized ?? "",
      address: (d?.address as string | null) ?? null,
      deliveryInstructions: (d?.delivery_instructions as string | null) ?? null,
      packageCount: (d?.package_count as number | null) ?? null,
      itemSummary: itemsByOrder.get(r.direct_order_id) ?? [],
      paymentStatus: o?.payment_status ?? "—",
      amountToCollect: collectable ? balance : 0,
      dispatchStatus: (d?.dispatch_status as string) ?? "—",
      recipientName: (d?.recipient_name as string | null) ?? null,
      exceptionNote: (d?.delivery_exception_reason as string | null) ?? null,
    };
  });

  return runSheetHeader(b, driverName, vehicleReg, zoneName, stops);
}

function runSheetHeader(
  b: Record<string, unknown>,
  driverName: string | null,
  vehicleReg: string | null,
  zoneName: string | null,
  stops: RunSheetStop[],
): RunSheet {
  return {
    batchReference: b.batch_reference as string,
    serviceDate: b.service_date as string,
    driverName,
    vehicleRegistration: vehicleReg,
    routeOrZone: zoneName,
    plannedDispatchTime: (b.planned_dispatch_time as string | null) ?? null,
    actualDispatchTime: (b.actual_dispatch_time as string | null) ?? null,
    status: b.status as string,
    stops,
  };
}

// ─── Collection reconciliation (Part J) ───────────────────────────────────────

export type ReconciliationRow = {
  driverName: string | null;
  batchReference: string | null;
  orderReference: string;
  customerName: string;
  amountExpected: number;
  amountCollected: number;
  methods: string[];
  references: string[];
  lastCollectionAt: string | null;
  ledgerStatus: string;
  variance: number;
  reconciliationStatus: "reconciled" | "outstanding" | "over";
};

export type Reconciliation = {
  serviceDate: string;
  rows: ReconciliationRow[];
  totals: {
    expected: number;
    collected: number;
    outstanding: number;
    cash: number;
    pos: number;
    transfer: number;
    unresolvedVariances: number;
  };
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export async function fetchReconciliation(serviceDay: string): Promise<Reconciliation> {
  const svc = createSupabaseServiceClient();

  // Financial source of truth = the payment ledger + order header.
  const { data: orders } = await svc
    .from("direct_orders")
    .select("id, order_reference, direct_customer_id, grand_total, amount_paid, balance_due, payment_status")
    .eq("service_day", serviceDay)
    .eq("fulfilment_method", "delivery");
  const orderRows = (orders ?? []) as Array<{
    id: string;
    order_reference: string;
    direct_customer_id: string;
    grand_total: number;
    amount_paid: number;
    balance_due: number;
    payment_status: string;
  }>;
  if (orderRows.length === 0) {
    return { serviceDate: serviceDay, rows: [], totals: emptyTotals() };
  }
  const orderIds = orderRows.map((o) => o.id);

  const [custRes, payRes, delRes] = await Promise.all([
    svc.from("direct_customers").select("id, full_name").in("id", [...new Set(orderRows.map((o) => o.direct_customer_id))]),
    svc
      .from("direct_order_payments")
      .select("direct_order_id, txn_type, amount, payment_method, reference, recorded_at")
      .in("direct_order_id", orderIds),
    svc.from("direct_order_deliveries").select("direct_order_id, assigned_driver_id, dispatch_batch_id").in("direct_order_id", orderIds),
  ]);
  const custById = new Map(((custRes.data ?? []) as Array<{ id: string; full_name: string }>).map((c) => [c.id, c.full_name]));

  // Aggregate ledger collections per order (pay-on-delivery methods only).
  type Agg = { collected: number; methods: Set<string>; refs: Set<string>; last: string | null; cash: number; pos: number; transfer: number };
  const aggByOrder = new Map<string, Agg>();
  for (const p of (payRes.data ?? []) as Array<{ direct_order_id: string; txn_type: string; amount: number; payment_method: string; reference: string | null; recorded_at: string }>) {
    if (!["cash", "pos", "bank_transfer"].includes(p.payment_method)) continue;
    const signed = p.txn_type === "refund" || p.txn_type === "reversal" ? -Number(p.amount) : Number(p.amount);
    const a = aggByOrder.get(p.direct_order_id) ?? { collected: 0, methods: new Set(), refs: new Set(), last: null, cash: 0, pos: 0, transfer: 0 };
    a.collected += signed;
    a.methods.add(p.payment_method);
    if (p.reference) a.refs.add(p.reference);
    if (!a.last || p.recorded_at > a.last) a.last = p.recorded_at;
    if (p.payment_method === "cash") a.cash += signed;
    else if (p.payment_method === "pos") a.pos += signed;
    else if (p.payment_method === "bank_transfer") a.transfer += signed;
    aggByOrder.set(p.direct_order_id, a);
  }

  const delByOrder = new Map(((delRes.data ?? []) as Array<{ direct_order_id: string; assigned_driver_id: string | null; dispatch_batch_id: string | null }>).map((d) => [d.direct_order_id, d]));
  const driverIds = [...new Set([...delByOrder.values()].map((d) => d.assigned_driver_id).filter(Boolean) as string[])];
  const { data: drivers } = driverIds.length
    ? await svc.from("direct_drivers").select("id, name").in("id", driverIds)
    : { data: [] as Array<{ id: string; name: string }> };
  const driverById = new Map(((drivers ?? []) as Array<{ id: string; name: string }>).map((d) => [d.id, d.name]));
  const batchIds = [...new Set([...delByOrder.values()].map((d) => d.dispatch_batch_id).filter(Boolean) as string[])];
  const { data: batches } = batchIds.length
    ? await svc.from("dispatch_batches").select("id, batch_reference").in("id", batchIds)
    : { data: [] as Array<{ id: string; batch_reference: string }> };
  const batchById = new Map(((batches ?? []) as Array<{ id: string; batch_reference: string }>).map((b) => [b.id, b.batch_reference]));

  const totals = emptyTotals();
  const rows: ReconciliationRow[] = orderRows.map((o) => {
    const a = aggByOrder.get(o.id);
    const collected = round2(a?.collected ?? 0);
    const expected = round2(Number(o.grand_total) || 0);
    const variance = round2(expected - collected);
    const del = delByOrder.get(o.id);
    const status: ReconciliationRow["reconciliationStatus"] =
      variance <= 0.005 && variance >= -0.005 ? "reconciled" : variance < 0 ? "over" : "outstanding";
    totals.expected = round2(totals.expected + expected);
    totals.collected = round2(totals.collected + collected);
    totals.outstanding = round2(totals.outstanding + Math.max(0, variance));
    totals.cash = round2(totals.cash + (a?.cash ?? 0));
    totals.pos = round2(totals.pos + (a?.pos ?? 0));
    totals.transfer = round2(totals.transfer + (a?.transfer ?? 0));
    if (status !== "reconciled") totals.unresolvedVariances += 1;
    return {
      driverName: del?.assigned_driver_id ? driverById.get(del.assigned_driver_id) ?? null : null,
      batchReference: del?.dispatch_batch_id ? batchById.get(del.dispatch_batch_id) ?? null : null,
      orderReference: o.order_reference,
      customerName: custById.get(o.direct_customer_id) ?? "Direct Customer",
      amountExpected: expected,
      amountCollected: collected,
      methods: a ? [...a.methods] : [],
      references: a ? [...a.refs] : [],
      lastCollectionAt: a?.last ?? null,
      ledgerStatus: o.payment_status,
      variance,
      reconciliationStatus: status,
    };
  });

  return { serviceDate: serviceDay, rows, totals };
}

function emptyTotals(): Reconciliation["totals"] {
  return { expected: 0, collected: 0, outstanding: 0, cash: 0, pos: 0, transfer: 0, unresolvedVariances: 0 };
}

// ─── Batch order listing for the sequencing UI ────────────────────────────────

export type BatchOrderRow = {
  orderId: string;
  orderReference: string;
  customerName: string;
  sequence: number | null;
  packagingStatus: string;
  dispatchStatus: string;
};

export async function listBatchOrders(batchId: string): Promise<BatchOrderRow[]> {
  const svc = createSupabaseServiceClient();
  const { data: members } = await svc
    .from("dispatch_batch_orders")
    .select("direct_order_id, sequence_no")
    .eq("dispatch_batch_id", batchId)
    .eq("is_active", true);
  const rows = (members ?? []) as Array<{ direct_order_id: string; sequence_no: number | null }>;
  if (rows.length === 0) return [];
  rows.sort((a, b) => (a.sequence_no ?? 9999) - (b.sequence_no ?? 9999));
  const orderIds = rows.map((r) => r.direct_order_id);
  const [ordersRes, delsRes] = await Promise.all([
    svc.from("direct_orders").select("id, order_reference, direct_customer_id").in("id", orderIds),
    svc.from("direct_order_deliveries").select("direct_order_id, packaging_status, dispatch_status").in("direct_order_id", orderIds),
  ]);
  const orders = (ordersRes.data ?? []) as Array<{ id: string; order_reference: string; direct_customer_id: string }>;
  const custIds = [...new Set(orders.map((o) => o.direct_customer_id))];
  const { data: custs } = await svc.from("direct_customers").select("id, full_name").in("id", custIds);
  const custById = new Map(((custs ?? []) as Array<{ id: string; full_name: string }>).map((c) => [c.id, c.full_name]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const delById = new Map(((delsRes.data ?? []) as Array<{ direct_order_id: string; packaging_status: string; dispatch_status: string }>).map((d) => [d.direct_order_id, d]));
  return rows.map((r) => {
    const o = orderById.get(r.direct_order_id);
    const d = delById.get(r.direct_order_id);
    return {
      orderId: r.direct_order_id,
      orderReference: o?.order_reference ?? "—",
      customerName: o ? custById.get(o.direct_customer_id) ?? "Direct Customer" : "Direct Customer",
      sequence: r.sequence_no,
      packagingStatus: d?.packaging_status ?? "—",
      dispatchStatus: d?.dispatch_status ?? "—",
    };
  });
}
