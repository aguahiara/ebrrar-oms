// Server-only builder for the Direct Customer packaging manifest (Activity 8B).
//
// Surfaces ONLY orders that are both (a) released to production — exploded_at +
// order_batch_id set by release_direct_order (migration 043/045) — AND (b) whose
// (Direct Customers system customer, service_day) has an active dashboard_release.
// "Approved for Production" alone is NOT enough: the day must be released so
// kitchen/portioning quantities and this manifest become available (operational
// sequence steps 5–7). Production records are the operational source of truth;
// the immutable direct snapshot supplies customer-facing detail. See
// lib/direct-manifest-build.ts for the pure quantity/grouping logic.
//
// Uses the SERVICE-ROLE client (direct_* is service-role-only); permission is
// enforced by the calling API route, never here.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { outstandingWarning, type PackagingStatus } from "@/lib/direct-dispatch-status";
import {
  buildManifestOrder,
  groupManifest,
  type GroupedManifest,
  type ManifestOrder,
  type ManifestOrderInput,
  type OperationalLineRow,
  type SnapshotComponent,
  type SnapshotItem,
} from "@/lib/direct-manifest-build";
import type { FulfilmentMethod, PaymentStatus } from "@/lib/direct-order-types";

export type ManifestFilters = {
  fulfilmentMethod?: FulfilmentMethod;
  deliveryZone?: string;
};

export type ManifestResult = {
  serviceDate: string;
  released: boolean;
  grouped: GroupedManifest;
  orders: ManifestOrder[];
};

type Svc = ReturnType<typeof createSupabaseServiceClient>;

async function systemCustomerId(svc: Svc): Promise<string | null> {
  const { data } = await svc
    .from("customer")
    .select("id")
    .eq("is_system_customer", true)
    .eq("display_name", "Direct Customers")
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

/** True when the Direct Customers day has an active (non-revoked) release. */
async function dayIsReleased(svc: Svc, systemCustomer: string, serviceDay: string): Promise<boolean> {
  const { data } = await svc
    .from("dashboard_release")
    .select("id, revoked_at")
    .eq("customer_id", systemCustomer)
    .eq("service_day", serviceDay)
    .maybeSingle();
  const row = data as { revoked_at: string | null } | null;
  return row != null && row.revoked_at == null;
}

export async function fetchDirectManifest(
  serviceDay: string,
  filters: ManifestFilters = {},
): Promise<ManifestResult> {
  const svc = createSupabaseServiceClient();

  const sysCustomer = await systemCustomerId(svc);
  const released = sysCustomer ? await dayIsReleased(svc, sysCustomer, serviceDay) : false;

  const empty: ManifestResult = {
    serviceDate: serviceDay,
    released,
    grouped: { serviceDate: serviceDay, deliveryGroups: [], pickupGroup: [], totalOrders: 0 },
    orders: [],
  };
  if (!released) return empty;

  // 1. Released direct orders for the day (exploded + batched).
  let orderQuery = svc
    .from("direct_orders")
    .select(
      "id, order_reference, service_day, fulfilment_method, order_batch_id, exploded_at, payment_status, grand_total, amount_paid, balance_due, customer_notes, internal_notes, direct_customer_id",
    )
    .eq("service_day", serviceDay)
    .not("exploded_at", "is", null)
    .not("order_batch_id", "is", null);
  if (filters.fulfilmentMethod) orderQuery = orderQuery.eq("fulfilment_method", filters.fulfilmentMethod);

  const { data: orderRows, error: orderErr } = await orderQuery;
  if (orderErr) throw new Error(`Failed to load direct orders: ${orderErr.message}`);
  const orders = (orderRows ?? []) as Array<{
    id: string;
    order_reference: string;
    service_day: string;
    fulfilment_method: FulfilmentMethod;
    order_batch_id: string;
    payment_status: PaymentStatus;
    grand_total: number;
    amount_paid: number;
    balance_due: number;
    customer_notes: string | null;
    internal_notes: string | null;
    direct_customer_id: string;
  }>;
  if (orders.length === 0) return { ...empty, released };

  const orderIds = orders.map((o) => o.id);
  const batchIds = orders.map((o) => o.order_batch_id);
  const customerIds = [...new Set(orders.map((o) => o.direct_customer_id))];

  // 2. Bulk-load the related rows.
  const [customersRes, deliveriesRes, itemsRes, componentsRes, linesRes] = await Promise.all([
    svc.from("direct_customers").select("id, full_name, mobile_normalized").in("id", customerIds),
    svc
      .from("direct_order_deliveries")
      .select(
        "direct_order_id, fulfilment_method, address, delivery_zone_snapshot, delivery_zone_id, packaging_status, dispatch_status, packaging_notes, package_count, assigned_driver_id, dispatch_batch_id",
      )
      .in("direct_order_id", orderIds),
    svc
      .from("direct_order_items")
      .select("id, direct_order_id, item_type, name_snapshot, quantity")
      .in("direct_order_id", orderIds)
      .eq("is_current", true)
      .order("sort_order"),
    svc
      .from("direct_order_item_components")
      .select(
        "direct_order_id, direct_order_item_id, component_type, name_snapshot, quantity, cut, size, subtype, operational_treatment",
      )
      .in("direct_order_id", orderIds)
      .order("sort_order"),
    svc
      .from("order_line")
      .select(
        "id, order_batch_id, meal_name_raw, side_name, swallow_name, quantity, line_notes, menu_item:menu_item_id(canonical_name)",
      )
      .in("order_batch_id", batchIds)
      .is("deleted_at", null),
  ]);

  const customerById = new Map(
    ((customersRes.data ?? []) as Array<{ id: string; full_name: string; mobile_normalized: string }>).map(
      (c) => [c.id, c],
    ),
  );
  const deliveryByOrder = new Map(
    ((deliveriesRes.data ?? []) as Array<Record<string, unknown>>).map((d) => [
      d.direct_order_id as string,
      d,
    ]),
  );

  // Snapshot items/components grouped by order.
  const itemsByOrder = new Map<string, SnapshotItem[]>();
  for (const it of (itemsRes.data ?? []) as Array<SnapshotItem & { direct_order_id: string }>) {
    const list = itemsByOrder.get(it.direct_order_id) ?? [];
    list.push({ id: it.id, item_type: it.item_type, name_snapshot: it.name_snapshot, quantity: it.quantity });
    itemsByOrder.set(it.direct_order_id, list);
  }
  const componentsByOrder = new Map<string, SnapshotComponent[]>();
  for (const c of (componentsRes.data ?? []) as Array<SnapshotComponent & { direct_order_id: string }>) {
    const list = componentsByOrder.get(c.direct_order_id) ?? [];
    list.push(c);
    componentsByOrder.set(c.direct_order_id, list);
  }

  // Operational lines grouped by batch, with their protein lines.
  const lineRows = (linesRes.data ?? []) as Array<{
    id: string;
    order_batch_id: string;
    meal_name_raw: string | null;
    side_name: string | null;
    swallow_name: string | null;
    quantity: number;
    line_notes: string | null;
    menu_item: { canonical_name: string } | { canonical_name: string }[] | null;
  }>;
  const proteinByLine = new Map<string, OperationalLineRow["proteins"]>();
  const lineIds = lineRows.map((l) => l.id);
  for (let i = 0; i < lineIds.length; i += 200) {
    const chunk = lineIds.slice(i, i + 200);
    if (chunk.length === 0) break;
    const { data: pRows } = await svc
      .from("order_protein_lines")
      .select("order_line_id, protein_type, quantity, cut, size, subtype")
      .in("order_line_id", chunk);
    for (const p of (pRows ?? []) as Array<{
      order_line_id: string;
      protein_type: string;
      quantity: number;
      cut: string | null;
      size: string | null;
      subtype: string | null;
    }>) {
      const list = proteinByLine.get(p.order_line_id) ?? [];
      list.push({ protein_type: p.protein_type, quantity: p.quantity, cut: p.cut, size: p.size, subtype: p.subtype });
      proteinByLine.set(p.order_line_id, list);
    }
  }
  const linesByBatch = new Map<string, OperationalLineRow[]>();
  for (const l of lineRows) {
    const mi = Array.isArray(l.menu_item) ? l.menu_item[0] : l.menu_item;
    const meal = mi?.canonical_name ?? l.meal_name_raw ?? "";
    const list = linesByBatch.get(l.order_batch_id) ?? [];
    list.push({
      meal,
      side_name: l.side_name,
      swallow_name: l.swallow_name,
      quantity: l.quantity,
      line_notes: l.line_notes,
      proteins: proteinByLine.get(l.id) ?? [],
    });
    linesByBatch.set(l.order_batch_id, list);
  }

  // Driver names for assignment display.
  const driverIds = [
    ...new Set(
      [...deliveryByOrder.values()].map((d) => d.assigned_driver_id as string | null).filter(Boolean) as string[],
    ),
  ];
  const driverById = new Map<string, string>();
  if (driverIds.length > 0) {
    const { data: drivers } = await svc.from("direct_drivers").select("id, name").in("id", driverIds);
    for (const d of (drivers ?? []) as Array<{ id: string; name: string }>) driverById.set(d.id, d.name);
  }
  // Batch references + route labels.
  const batchDispatchIds = [
    ...new Set(
      [...deliveryByOrder.values()].map((d) => d.dispatch_batch_id as string | null).filter(Boolean) as string[],
    ),
  ];
  const batchById = new Map<string, { reference: string; route: string | null }>();
  if (batchDispatchIds.length > 0) {
    const { data: batches } = await svc
      .from("dispatch_batches")
      .select("id, batch_reference, route_label")
      .in("id", batchDispatchIds);
    for (const b of (batches ?? []) as Array<{ id: string; batch_reference: string; route_label: string | null }>)
      batchById.set(b.id, { reference: b.batch_reference, route: b.route_label });
  }

  // 3. Assemble.
  const built: ManifestOrder[] = [];
  for (const o of orders) {
    const delivery = deliveryByOrder.get(o.id);
    const zone =
      (delivery?.delivery_zone_snapshot as string | null) ?? null;
    if (filters.deliveryZone && (zone ?? "") !== filters.deliveryZone) continue;
    const customer = customerById.get(o.direct_customer_id);
    const driverId = (delivery?.assigned_driver_id as string | null) ?? null;
    const batchId = (delivery?.dispatch_batch_id as string | null) ?? null;
    const batch = batchId ? batchById.get(batchId) : undefined;

    const input: ManifestOrderInput = {
      orderId: o.id,
      orderReference: o.order_reference,
      serviceDate: o.service_day,
      customerName: customer?.full_name ?? "Direct Customer",
      mobileNormalized: customer?.mobile_normalized ?? "",
      fulfilmentMethod: o.fulfilment_method,
      deliveryZone: zone,
      deliveryAddress: (delivery?.address as string | null) ?? null,
      pickupIndicator: o.fulfilment_method === "pickup",
      items: itemsByOrder.get(o.id) ?? [],
      components: componentsByOrder.get(o.id) ?? [],
      operationalLines: linesByBatch.get(o.order_batch_id) ?? [],
      packagingNotes: (delivery?.packaging_notes as string | null) ?? null,
      customerNotes: o.customer_notes,
      internalNotes: o.internal_notes,
      paymentStatus: o.payment_status,
      outstanding: outstandingWarning({ paymentStatus: o.payment_status, balanceDue: o.balance_due }),
      productionReleased: true,
      packagingStatus: ((delivery?.packaging_status as PackagingStatus) ?? "pending"),
      dispatchStatus: (delivery?.dispatch_status as string) ?? "pending",
      driverName: driverId ? driverById.get(driverId) ?? null : null,
      batchReference: batch?.reference ?? null,
      routeLabel: batch?.route ?? null,
      packageCount: (delivery?.package_count as number | null) ?? null,
    };
    built.push(buildManifestOrder(input));
  }

  return {
    serviceDate: serviceDay,
    released,
    grouped: groupManifest(built),
    orders: built,
  };
}
