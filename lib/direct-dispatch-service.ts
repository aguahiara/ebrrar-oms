// Server-only orchestration for Direct Customer packaging & dispatch (Activity
// 8B). Thin wrappers over the migration-046 SECURITY DEFINER RPCs — every
// multi-record mutation is a single atomic, lock-guarded, idempotent DB
// transaction. Uses the SERVICE-ROLE client (direct_* is service-role-only);
// permission is enforced by the calling API route, never here. Dispatch NEVER
// changes payment (enforced in the RPCs).

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import type { PackagingStatus } from "@/lib/direct-dispatch-status";

type Svc = ReturnType<typeof createSupabaseServiceClient>;

function rpcError(message: string): Error {
  // Surface a staff-friendly message; never leak SQL/stack detail.
  return new Error(message.replace(/^ERROR:\s*/i, "").trim() || "Operation failed.");
}

async function callRpc<T>(svc: Svc, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await svc.rpc(fn, args);
  if (error) throw rpcError(error.message);
  return data as T;
}

// ─── Packaging ────────────────────────────────────────────────────────────────

export async function transitionPackaging(input: {
  orderId: string;
  to: PackagingStatus;
  actor: string;
  note?: string | null;
  packageCount?: number | null;
}): Promise<{ packaging_status: string; idempotent: boolean }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_packaging_transition", {
    p_order_id: input.orderId,
    p_to: input.to,
    p_actor: input.actor,
    p_note: input.note ?? null,
    p_package_count: input.packageCount ?? null,
  });
}

// ─── Delivery assignment ──────────────────────────────────────────────────────

export async function assignDelivery(input: {
  orderId: string;
  driverId: string;
  vehicleId?: string | null;
  actor: string;
}): Promise<{ dispatch_status: string; idempotent: boolean }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_assign_delivery", {
    p_order_id: input.orderId,
    p_driver_id: input.driverId,
    p_vehicle_id: input.vehicleId ?? null,
    p_actor: input.actor,
  });
}

// ─── Dispatch batches ─────────────────────────────────────────────────────────

export async function createDispatchBatch(input: {
  serviceDate: string;
  deliveryZoneId?: string | null;
  routeLabel?: string | null;
  driverId?: string | null;
  vehicleId?: string | null;
  plannedDispatchTime?: string | null;
  notes?: string | null;
  actor: string;
}): Promise<{ id: string; batch_reference: string; status: string }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_create_dispatch_batch", {
    p: {
      service_date: input.serviceDate,
      delivery_zone_id: input.deliveryZoneId ?? null,
      route_label: input.routeLabel ?? null,
      assigned_driver_id: input.driverId ?? null,
      assigned_vehicle_id: input.vehicleId ?? null,
      planned_dispatch_time: input.plannedDispatchTime ?? null,
      notes: input.notes ?? null,
      created_by: input.actor,
    },
  });
}

export async function addOrderToBatch(input: { batchId: string; orderId: string; actor: string }) {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_add_order_to_batch", {
    p_batch_id: input.batchId,
    p_order_id: input.orderId,
    p_actor: input.actor,
  });
}

export async function removeOrderFromBatch(input: { batchId: string; orderId: string; actor: string }) {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_remove_order_from_batch", {
    p_batch_id: input.batchId,
    p_order_id: input.orderId,
    p_actor: input.actor,
  });
}

export async function dispatchBatch(input: {
  batchId: string;
  actor: string;
  override?: boolean;
  overrideReason?: string | null;
}): Promise<{ batch_id: string; status: string; already_dispatched: boolean; dispatched_count: number }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_dispatch_batch", {
    p_batch_id: input.batchId,
    p_actor: input.actor,
    p_override: input.override ?? false,
    p_override_reason: input.overrideReason ?? null,
  });
}

// ─── Delivery confirmation ────────────────────────────────────────────────────

export async function markDelivered(input: {
  orderId: string;
  actor: string;
  recipient?: string | null;
  note?: string | null;
}): Promise<{ dispatch_status: string; idempotent: boolean }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_mark_delivered", {
    p_order_id: input.orderId,
    p_actor: input.actor,
    p_recipient: input.recipient ?? null,
    p_note: input.note ?? null,
  });
}

export async function markDeliveryFailed(input: {
  orderId: string;
  actor: string;
  reason: string;
}): Promise<{ dispatch_status: string; idempotent: boolean }> {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_mark_delivery_failed", {
    p_order_id: input.orderId,
    p_actor: input.actor,
    p_reason: input.reason,
  });
}

// ─── Pickup ───────────────────────────────────────────────────────────────────

export async function markPickupReady(input: { orderId: string; actor: string }) {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_pickup_ready", { p_order_id: input.orderId, p_actor: input.actor });
}

export async function markPickupCollected(input: {
  orderId: string;
  actor: string;
  recipient?: string | null;
  note?: string | null;
}) {
  const svc = createSupabaseServiceClient();
  return callRpc(svc, "direct_pickup_collected", {
    p_order_id: input.orderId,
    p_actor: input.actor,
    p_recipient: input.recipient ?? null,
    p_note: input.note ?? null,
  });
}

// ─── Driver / vehicle masters (minimal) ───────────────────────────────────────

export type Driver = { id: string; name: string; mobile: string | null; active: boolean };
export type Vehicle = { id: string; registration_number: string; description: string | null; active: boolean };

export async function listDrivers(activeOnly = false): Promise<Driver[]> {
  const svc = createSupabaseServiceClient();
  let q = svc.from("direct_drivers").select("id, name, mobile, active").order("name");
  if (activeOnly) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw rpcError(error.message);
  return (data ?? []) as Driver[];
}

export async function createDriver(input: {
  name: string;
  mobile?: string | null;
  mobileNormalized?: string | null;
  staffUserId?: string | null;
  actor: string;
}): Promise<Driver> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc
    .from("direct_drivers")
    .insert({
      name: input.name,
      mobile: input.mobile ?? null,
      mobile_normalized: input.mobileNormalized ?? null,
      staff_user_id: input.staffUserId ?? null,
      created_by: input.actor,
    })
    .select("id, name, mobile, active")
    .single();
  if (error) throw rpcError(error.message);
  return data as Driver;
}

export async function listVehicles(activeOnly = false): Promise<Vehicle[]> {
  const svc = createSupabaseServiceClient();
  let q = svc.from("direct_vehicles").select("id, registration_number, description, active").order("registration_number");
  if (activeOnly) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw rpcError(error.message);
  return (data ?? []) as Vehicle[];
}

export async function createVehicle(input: {
  registrationNumber: string;
  description?: string | null;
  actor: string;
}): Promise<Vehicle> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc
    .from("direct_vehicles")
    .insert({
      registration_number: input.registrationNumber,
      description: input.description ?? null,
      created_by: input.actor,
    })
    .select("id, registration_number, description, active")
    .single();
  if (error) throw rpcError(error.message);
  return data as Vehicle;
}

// ─── Dispatch batch listing (for the dispatch board) ──────────────────────────

export type DispatchBatchRow = {
  id: string;
  batch_reference: string;
  service_date: string;
  status: string;
  route_label: string | null;
  planned_dispatch_time: string | null;
  actual_dispatch_time: string | null;
  order_count: number;
};

export async function listDispatchBatches(serviceDate: string): Promise<DispatchBatchRow[]> {
  const svc = createSupabaseServiceClient();
  const { data, error } = await svc
    .from("dispatch_batches")
    .select("id, batch_reference, service_date, status, route_label, planned_dispatch_time, actual_dispatch_time")
    .eq("service_date", serviceDate)
    .order("batch_reference");
  if (error) throw rpcError(error.message);
  const batches = (data ?? []) as Array<Omit<DispatchBatchRow, "order_count">>;
  if (batches.length === 0) return [];

  const { data: members } = await svc
    .from("dispatch_batch_orders")
    .select("dispatch_batch_id")
    .in(
      "dispatch_batch_id",
      batches.map((b) => b.id),
    )
    .eq("is_active", true);
  const counts = new Map<string, number>();
  for (const m of (members ?? []) as Array<{ dispatch_batch_id: string }>) {
    counts.set(m.dispatch_batch_id, (counts.get(m.dispatch_batch_id) ?? 0) + 1);
  }
  return batches.map((b) => ({ ...b, order_count: counts.get(b.id) ?? 0 }));
}
