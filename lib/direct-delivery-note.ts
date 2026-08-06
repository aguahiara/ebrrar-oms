// Server-only delivery-note builder for direct delivery orders (Activity 8B,
// Part M). Produces a simple, printable HTML/PDF-ready view. It is NOT a tax
// invoice and must not expose internal UUIDs. Uses the SERVICE-ROLE client;
// permission is enforced by the calling API route.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { outstandingWarning } from "@/lib/direct-dispatch-status";

const EBRRAR_IDENTITY = "Ebrrar Kitchen";

export type DeliveryNote = {
  ebrrarIdentity: string;
  serviceDate: string;
  orderReference: string;
  customerName: string;
  mobileNormalized: string;
  deliveryAddress: string | null;
  deliveryZone: string | null;
  itemSummary: string[];
  packageCount: number | null;
  driverName: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  recipientName: string | null;
  exceptionNote: string | null;
  paymentLabel: string;
  outstanding: boolean;
  balanceDue: number;
  isTaxInvoice: false;
};

/** Build the delivery-note data. Throws if the order is not a delivery order. */
export async function fetchDeliveryNote(orderId: string): Promise<DeliveryNote> {
  const svc = createSupabaseServiceClient();

  const { data: order, error } = await svc
    .from("direct_orders")
    .select(
      "id, order_reference, service_day, fulfilment_method, payment_status, balance_due, direct_customer_id",
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!order) throw new Error("Order not found.");
  if ((order as { fulfilment_method: string }).fulfilment_method !== "delivery") {
    throw new Error("Delivery notes are only available for delivery orders.");
  }

  const [customerRes, deliveryRes, itemsRes] = await Promise.all([
    svc
      .from("direct_customers")
      .select("full_name, mobile_normalized")
      .eq("id", (order as { direct_customer_id: string }).direct_customer_id)
      .maybeSingle(),
    svc
      .from("direct_order_deliveries")
      .select(
        "address, delivery_zone_snapshot, package_count, dispatched_at, delivered_at, recipient_name, delivery_exception_reason, assigned_driver_id",
      )
      .eq("direct_order_id", orderId)
      .maybeSingle(),
    svc
      .from("direct_order_items")
      .select("name_snapshot, quantity")
      .eq("direct_order_id", orderId)
      .eq("is_current", true)
      .order("sort_order"),
  ]);

  const customer = customerRes.data as { full_name: string; mobile_normalized: string } | null;
  const delivery = deliveryRes.data as Record<string, unknown> | null;

  let driverName: string | null = null;
  const driverId = (delivery?.assigned_driver_id as string | null) ?? null;
  if (driverId) {
    const { data: d } = await svc.from("direct_drivers").select("name").eq("id", driverId).maybeSingle();
    driverName = (d as { name: string } | null)?.name ?? null;
  }

  const itemSummary = ((itemsRes.data ?? []) as Array<{ name_snapshot: string; quantity: number }>).map(
    (i) => (i.quantity > 1 ? `${i.name_snapshot} ×${i.quantity}` : i.name_snapshot),
  );

  const paymentStatus = (order as { payment_status: string }).payment_status;
  const balanceDue = Number((order as { balance_due: number }).balance_due) || 0;
  const warn = outstandingWarning({ paymentStatus, balanceDue });

  return {
    ebrrarIdentity: EBRRAR_IDENTITY,
    serviceDate: (order as { service_day: string }).service_day,
    orderReference: (order as { order_reference: string }).order_reference,
    customerName: customer?.full_name ?? "Direct Customer",
    mobileNormalized: customer?.mobile_normalized ?? "",
    deliveryAddress: (delivery?.address as string | null) ?? null,
    deliveryZone: (delivery?.delivery_zone_snapshot as string | null) ?? null,
    itemSummary,
    packageCount: (delivery?.package_count as number | null) ?? null,
    driverName,
    dispatchedAt: (delivery?.dispatched_at as string | null) ?? null,
    deliveredAt: (delivery?.delivered_at as string | null) ?? null,
    recipientName: (delivery?.recipient_name as string | null) ?? null,
    exceptionNote: (delivery?.delivery_exception_reason as string | null) ?? null,
    paymentLabel: warn.label,
    outstanding: warn.outstanding,
    balanceDue: warn.balanceDue,
    isTaxInvoice: false,
  };
}

function esc(s: string | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string),
  );
}

/** Pure printable HTML for the delivery note. No UUIDs anywhere. */
export function renderDeliveryNoteHtml(note: DeliveryNote): string {
  const items = note.itemSummary.length
    ? note.itemSummary.map((i) => `<li>${esc(i)}</li>`).join("")
    : "<li>(no items)</li>";
  const outstanding = note.outstanding
    ? `<p class="warn">Outstanding balance: ₦${note.balanceDue.toLocaleString()} (${esc(note.paymentLabel)})</p>`
    : `<p class="ok">Payment: ${esc(note.paymentLabel)}</p>`;
  const exception = note.exceptionNote
    ? `<p class="warn">Delivery exception: ${esc(note.exceptionNote)}</p>`
    : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>Delivery Note ${esc(note.orderReference)}</title>
<style>
  body{font-family:system-ui,Arial,sans-serif;margin:2rem;color:#111;max-width:640px}
  h1{font-size:1.4rem;margin:0}
  .muted{color:#555;font-size:.85rem}
  .grid{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem;margin:1rem 0}
  .grid dt{font-weight:600}
  ul{margin:.25rem 0 1rem 1.1rem}
  .warn{color:#a30000;font-weight:600}
  .ok{color:#0a5c2b}
  .sig{margin-top:2rem;border-top:1px solid #999;padding-top:.5rem}
  .sigline{display:inline-block;border-bottom:1px solid #333;min-width:220px;height:2rem}
  .footer{margin-top:2rem;font-size:.75rem;color:#777}
  @media print{body{margin:0}}
</style></head><body>
  <h1>${esc(note.ebrrarIdentity)} — Delivery Note</h1>
  <p class="muted">Service date: ${esc(note.serviceDate)} · Order ${esc(note.orderReference)}</p>
  <dl class="grid">
    <dt>Customer</dt><dd>${esc(note.customerName)} (${esc(note.mobileNormalized)})</dd>
    <dt>Delivery zone</dt><dd>${esc(note.deliveryZone) || "—"}</dd>
    <dt>Address</dt><dd>${esc(note.deliveryAddress) || "—"}</dd>
    <dt>Driver</dt><dd>${esc(note.driverName) || "—"}</dd>
    <dt>Packages</dt><dd>${note.packageCount ?? "—"}</dd>
    <dt>Dispatched</dt><dd>${esc(note.dispatchedAt) || "—"}</dd>
    <dt>Delivered</dt><dd>${esc(note.deliveredAt) || "—"}</dd>
  </dl>
  <strong>Items</strong>
  <ul>${items}</ul>
  ${outstanding}
  ${exception}
  <div class="sig">
    <p>Recipient name: ${esc(note.recipientName) || '<span class="sigline"></span>'}</p>
    <p>Signature: <span class="sigline"></span></p>
    <p>Confirmed at: ${esc(note.deliveredAt) || '<span class="sigline"></span>'}</p>
  </div>
  <p class="footer">This delivery note is a fulfilment record only and is NOT a tax invoice.</p>
</body></html>`;
}
