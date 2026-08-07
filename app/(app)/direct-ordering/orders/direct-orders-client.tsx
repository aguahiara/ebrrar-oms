"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  FulfilmentStatus,
  PaymentStatus,
  FulfilmentMethod,
} from "@/lib/direct-order-types";
import {
  apiJson,
  Banner,
  Card,
  inputClass,
  PageHeader,
  Pill,
  primaryBtn,
  subtleBtn,
} from "../_shared";
import AmendmentPanel, { type AmendCaps } from "./_amendment-panel";

type ListRow = {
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

type ReleaseDecision = {
  canRelease: boolean;
  alreadyReleased: boolean;
  blockers: string[];
  warnings: string[];
  portionProfileMessage: string | null;
  requiresPaymentOverride: boolean;
  paymentWarning: string | null;
};

type LedgerRow = {
  id: string;
  txn_type: string;
  amount: number;
  payment_date: string;
  payment_method_label: string;
  reference: string | null;
  payer_name: string | null;
  notes: string | null;
  reverses_payment_id: string | null;
  reversed: boolean;
  recorded_at: string;
};

type ItemRow = {
  id: string;
  name_snapshot: string;
  quantity: number;
  item_type: string;
  line_total_snapshot: number;
  revision_no: number;
};
type CompRow = {
  id: string;
  direct_order_item_id: string;
  component_type: string;
  name_snapshot: string;
  quantity: number;
  cut: string | null;
  operational_treatment: string;
};
type HistRow = {
  id: string;
  changed_at: string;
  status_domain: string;
  from_status: string | null;
  to_status: string;
  reason: string | null;
  notes: string | null;
};
type Detail = {
  order: Record<string, unknown>;
  customer: { full_name: string; mobile_normalized: string; email: string | null } | null;
  items: ItemRow[];
  components: CompRow[];
  delivery: Record<string, unknown> | null;
  history: HistRow[];
  release: ReleaseDecision;
  ledger: LedgerRow[];
  canViewPayments: boolean;
  source: string;
};

const PAYMENT_METHODS = [
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "cash", label: "Cash" },
  { value: "pos", label: "POS" },
  { value: "other", label: "Other" },
];

const ngn = (n: unknown) =>
  `₦${Number(n ?? 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dt = (s: unknown) => (s ? new Date(String(s)).toLocaleString("en-GB") : "—");

const statusTone = (s: FulfilmentStatus) =>
  s === "approved_for_production" || s === "in_production" || s === "packed" || s === "delivered"
    ? "green"
    : s === "declined" || s === "cancelled"
      ? "red"
      : s === "on_hold" || s === "amendment_required"
        ? "amber"
        : "zinc";

export default function DirectOrdersClient({ amendCaps }: { amendCaps: AmendCaps }) {
  const [rows, setRows] = useState<ListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Filters
  const [serviceDate, setServiceDate] = useState("");
  const [fulfilmentStatus, setFulfilmentStatus] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [fulfilmentMethod, setFulfilmentMethod] = useState("");
  const [releaseStatus, setReleaseStatus] = useState("");
  const [search, setSearch] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  // Detail drawer
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  // Payment form + release override
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("bank_transfer");
  const [payRef, setPayRef] = useState("");
  const [payPayer, setPayPayer] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams();
    if (serviceDate) qs.set("serviceDate", serviceDate);
    if (fulfilmentStatus) qs.set("fulfilmentStatus", fulfilmentStatus);
    if (paymentStatus) qs.set("paymentStatus", paymentStatus);
    if (fulfilmentMethod) qs.set("fulfilmentMethod", fulfilmentMethod);
    if (releaseStatus) qs.set("releaseStatus", releaseStatus);
    if (search.trim()) qs.set("search", search.trim());
    apiJson<{ orders: ListRow[] }>(`/api/direct-ordering/orders?${qs.toString()}`)
      .then((d) => {
        if (!alive) return;
        setRows(d.orders);
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load orders."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [refreshKey, serviceDate, fulfilmentStatus, paymentStatus, fulfilmentMethod, releaseStatus, search]);

  const loadDetail = useCallback((id: string) => {
    setOpenId(id);
    setDetail(null);
    setDetailLoading(true);
    setNote("");
    setOverride(false);
    setOverrideReason("");
    apiJson<Detail>(`/api/direct-ordering/orders/${id}`)
      .then(setDetail)
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load order."))
      .finally(() => setDetailLoading(false));
  }, []);

  async function act(action: string) {
    if (!openId) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const payload: Record<string, unknown> = { action, note: note || null };
      if (action === "release" && override) {
        payload.paymentOverride = true;
        payload.overrideReason = overrideReason || null;
      }
      const res = await fetch(`/api/direct-ordering/orders/${openId}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const blockers = (data.blockers as string[] | undefined)?.join(" ");
        throw new Error(blockers || data.error || "Action failed.");
      }
      if (action === "release") {
        setSuccess(
          data.alreadyReleased
            ? "Order was already released — no duplicate created."
            : `Released to production: batch created with ${data.orderLineCount} line(s), ${data.proteinLineCount} protein line(s).`,
        );
      } else {
        setSuccess("Done.");
      }
      loadDetail(openId);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function recordPayment() {
    if (!openId) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/direct-ordering/orders/${openId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(payAmount),
          paymentMethod: payMethod,
          reference: payRef || null,
          payerName: payPayer || null,
          notes: payNotes || null,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to record payment.");
      setSuccess(`Payment recorded. Paid ₦${data.amountPaid}, balance ₦${data.balanceDue} (${data.paymentStatus}).`);
      setPayAmount(""); setPayRef(""); setPayPayer(""); setPayNotes("");
      loadDetail(openId);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to record payment.");
    } finally {
      setBusy(false);
    }
  }

  async function reversePayment(paymentId: string) {
    if (!openId) return;
    const reason = window.prompt("Reason for reversing this payment (required):");
    if (reason == null) return;
    if (!reason.trim()) { setError("A reversal reason is required."); return; }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/direct-ordering/orders/${openId}/payments/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId, reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to reverse payment.");
      setSuccess(`Payment reversed. Paid ₦${data.amountPaid}, balance ₦${data.balanceDue} (${data.paymentStatus}).`);
      loadDetail(openId);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to reverse payment.");
    } finally {
      setBusy(false);
    }
  }

  const o = detail?.order as Record<string, unknown> | undefined;
  const combosOf = (itemId: string) =>
    (detail?.components ?? []).filter((c) => c.direct_order_item_id === itemId);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Direct Orders"
        description="Review, approve, and release submitted direct-customer orders into kitchen production. Payment is handled separately — approval never marks payment received."
      />
      <Banner error={error} success={success} />

      {/* Filters */}
      <Card>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <label className="text-xs text-zinc-500">
            Service date
            <input type="date" className={inputClass} value={serviceDate} onChange={(e) => setServiceDate(e.target.value)} />
          </label>
          <label className="text-xs text-zinc-500">
            Order status
            <select className={inputClass} value={fulfilmentStatus} onChange={(e) => setFulfilmentStatus(e.target.value)}>
              <option value="">All</option>
              {["submitted", "under_review", "confirmed", "on_hold", "approved_for_production", "in_production", "declined", "cancelled"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Payment status
            <select className={inputClass} value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
              <option value="">All</option>
              {["payment_pending", "partially_paid", "paid", "payment_on_delivery", "waived"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Fulfilment
            <select className={inputClass} value={fulfilmentMethod} onChange={(e) => setFulfilmentMethod(e.target.value)}>
              <option value="">All</option>
              <option value="pickup">pickup</option>
              <option value="delivery">delivery</option>
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Release
            <select className={inputClass} value={releaseStatus} onChange={(e) => setReleaseStatus(e.target.value)}>
              <option value="">All</option>
              <option value="unreleased">Not released</option>
              <option value="released">Released</option>
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Search (ref / name / mobile)
            <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="DCO-… / name / phone" />
          </label>
        </div>
      </Card>

      {/* List */}
      <Card>
        {loading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-zinc-500">No direct orders match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-zinc-500">
                  <th className="py-1 pr-3">Reference</th>
                  <th className="py-1 pr-3">Source</th>
                  <th className="py-1 pr-3">Submitted</th>
                  <th className="py-1 pr-3">Service</th>
                  <th className="py-1 pr-3">Customer</th>
                  <th className="py-1 pr-3">Fulfilment</th>
                  <th className="py-1 pr-3">Status</th>
                  <th className="py-1 pr-3">Payment</th>
                  <th className="py-1 pr-3">Total</th>
                  <th className="py-1 pr-3">Release</th>
                  <th className="py-1 pr-3"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-zinc-200/60 dark:border-zinc-700/60">
                    <td className="py-1.5 pr-3 font-medium">{r.order_reference}</td>
                    <td className="py-1.5 pr-3"><Pill tone="blue">{r.source}</Pill></td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{dt(r.submitted_at)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{r.service_day}</td>
                    <td className="py-1.5 pr-3">{r.customer_name}<br /><span className="text-xs text-zinc-500">{r.customer_mobile}</span></td>
                    <td className="py-1.5 pr-3">{r.fulfilment_method}</td>
                    <td className="py-1.5 pr-3"><Pill tone={statusTone(r.fulfilment_status)}>{r.fulfilment_status}</Pill></td>
                    <td className="py-1.5 pr-3"><Pill tone={r.payment_status === "paid" ? "green" : "amber"}>{r.payment_status}</Pill></td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{ngn(r.grand_total)}</td>
                    <td className="py-1.5 pr-3">{r.released ? <Pill tone="green">Released</Pill> : <Pill tone="zinc">—</Pill>}</td>
                    <td className="py-1.5 pr-3"><button className={subtleBtn} onClick={() => loadDetail(r.id)}>View</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Detail drawer */}
      {openId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => setOpenId(null)}>
          <div className="h-full w-full max-w-2xl overflow-y-auto bg-white p-5 shadow-xl dark:bg-zinc-900" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{String(o?.order_reference ?? "Order")}</h2>
              <button className={subtleBtn} onClick={() => setOpenId(null)}>Close</button>
            </div>
            {detailLoading || !detail ? (
              <p className="text-sm text-zinc-500">Loading…</p>
            ) : (
              <div className="space-y-4 text-sm">
                <Pill tone="blue">{detail.source}</Pill>

                {/* Release eligibility */}
                {detail.release.alreadyReleased ? (
                  <div className="rounded border border-green-300 bg-green-50 p-3 text-green-800 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200">
                    Released to production (order_batch {String(o?.order_batch_id ?? "")}). Exploded {dt(o?.exploded_at)}.
                  </div>
                ) : detail.release.blockers.length > 0 ? (
                  <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <p className="font-medium">Cannot release yet:</p>
                    <ul className="list-disc pl-5">{detail.release.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
                  </div>
                ) : detail.release.requiresPaymentOverride ? (
                  <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <p className="font-medium">Payment warning</p>
                    <p>{detail.release.paymentWarning}</p>
                  </div>
                ) : (
                  <div className="rounded border border-green-300 bg-green-50 p-3 text-green-800 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200">
                    Ready to release to production.
                  </div>
                )}

                {/* Amendments / regeneration / cancellation (Activity 8D) */}
                {(amendCaps.amend || amendCaps.cancel || amendCaps.viewRevisions) && o && (
                  <AmendmentPanel
                    orderId={openId}
                    order={o}
                    items={detail.items}
                    delivery={detail.delivery}
                    caps={amendCaps}
                    onChanged={() => loadDetail(openId)}
                  />
                )}

                {/* Header fields */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <Field label="Submitted" value={dt(o?.submitted_at)} />
                  <Field label="Service date" value={String(o?.service_day ?? "")} />
                  <Field label="Customer" value={detail.customer?.full_name ?? "—"} />
                  <Field label="Mobile" value={detail.customer?.mobile_normalized ?? "—"} />
                  <Field label="Fulfilment" value={String(o?.fulfilment_method ?? "")} />
                  <Field label="Delivery zone" value={detail.delivery ? String(detail.delivery.delivery_zone_id ?? "—") : "Pickup"} />
                  <Field label="Operational status" value={String(o?.fulfilment_status ?? "")} />
                  <Field label="Payment status" value={String(o?.payment_status ?? "")} />
                  <Field label="Release status" value={o?.order_batch_id ? "Released" : "Not released"} />
                  <Field label="Revision" value={String(detail.items[0]?.revision_no ?? 1)} />
                </div>

                {/* Items + components */}
                <div>
                  <h3 className="mb-1 font-medium">Items</h3>
                  <div className="space-y-2">
                    {detail.items.map((it) => (
                      <div key={String(it.id)} className="rounded border border-zinc-200 p-2 dark:border-zinc-700">
                        <div className="flex justify-between">
                          <span>{String(it.name_snapshot)} <span className="text-zinc-500">×{String(it.quantity)}</span> <Pill tone="zinc">{String(it.item_type)}</Pill></span>
                          <span>{ngn(it.line_total_snapshot)}</span>
                        </div>
                        <ul className="mt-1 pl-4 text-xs text-zinc-500">
                          {combosOf(String(it.id)).map((c) => (
                            <li key={String(c.id)}>
                              {String(c.component_type)}: {String(c.name_snapshot)} ×{String(c.quantity)}
                              {c.cut ? ` · ${String(c.cut)}` : ""} · {String(c.operational_treatment)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Money */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <Field label="Subtotal" value={ngn(o?.subtotal)} />
                  <Field label="Delivery fee" value={ngn(o?.delivery_charge)} />
                  <Field label="Tax" value={ngn(o?.tax_total)} />
                  <Field label="Discount" value={ngn(o?.discount_total)} />
                  <Field label="Grand total" value={ngn(o?.grand_total)} />
                  <Field label="Amount paid" value={ngn(o?.amount_paid)} />
                  <Field label="Balance due" value={ngn(o?.balance_due)} />
                </div>

                {/* Payments — clearly separated from order + release status */}
                {detail.canViewPayments && (
                  <div className="rounded border border-zinc-200 p-3 dark:border-zinc-700">
                    <h3 className="mb-2 font-medium">Payments</h3>
                    <div className="mb-2 grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded bg-zinc-100 p-2 dark:bg-zinc-800"><div className="text-zinc-500">Payment status</div><Pill tone={o?.payment_status === "paid" ? "green" : o?.payment_status === "partially_paid" ? "amber" : "red"}>{String(o?.payment_status)}</Pill></div>
                      <div className="rounded bg-zinc-100 p-2 dark:bg-zinc-800"><div className="text-zinc-500">Order status</div>{String(o?.fulfilment_status)}</div>
                      <div className="rounded bg-zinc-100 p-2 dark:bg-zinc-800"><div className="text-zinc-500">Production release</div>{o?.order_batch_id ? "Released" : "Not released"}</div>
                    </div>

                    {/* Ledger */}
                    {detail.ledger.length === 0 ? (
                      <p className="text-xs text-zinc-500">No payments recorded yet.</p>
                    ) : (
                      <table className="w-full text-xs">
                        <thead><tr className="text-left text-zinc-500"><th className="pr-2">Date</th><th className="pr-2">Type</th><th className="pr-2">Amount</th><th className="pr-2">Method</th><th className="pr-2">Ref</th><th className="pr-2"></th></tr></thead>
                        <tbody>
                          {detail.ledger.map((l) => (
                            <tr key={l.id} className={`border-t border-zinc-200/60 dark:border-zinc-700/60 ${l.txn_type === "reversal" ? "text-red-600 dark:text-red-400" : ""}`}>
                              <td className="pr-2 whitespace-nowrap">{l.payment_date}</td>
                              <td className="pr-2">{l.txn_type === "reversal" ? "Reversal" : "Payment"}{l.reversed ? " (reversed)" : ""}</td>
                              <td className="pr-2 whitespace-nowrap">{l.txn_type === "reversal" ? "−" : ""}{ngn(l.amount)}</td>
                              <td className="pr-2">{l.payment_method_label}</td>
                              <td className="pr-2">{l.reference ?? "—"}</td>
                              <td className="pr-2">{l.txn_type === "payment" && !l.reversed ? <button className={subtleBtn} disabled={busy} onClick={() => reversePayment(l.id)}>Reverse</button> : null}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}

                    {/* Record payment */}
                    {Number(o?.balance_due) > 0 && (
                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-zinc-200 pt-2 dark:border-zinc-700">
                        <input className={inputClass} type="number" placeholder="Amount (₦)" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                        <select className={inputClass} value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                          {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                        <input className={inputClass} placeholder="Transaction reference" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
                        <input className={inputClass} placeholder="Payer name (optional)" value={payPayer} onChange={(e) => setPayPayer(e.target.value)} />
                        <input className={`${inputClass} col-span-2`} placeholder="Note (optional)" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                        <button className={`${primaryBtn} col-span-2`} disabled={busy || !(Number(payAmount) > 0)} onClick={recordPayment}>Record payment</button>
                      </div>
                    )}
                  </div>
                )}

                {/* Notes */}
                {Boolean(o?.customer_notes || o?.internal_notes) && (
                  <div className="text-xs text-zinc-500">
                    {o?.customer_notes ? <p>Customer note: {String(o.customer_notes)}</p> : null}
                    {o?.internal_notes ? <p>Internal note: {String(o.internal_notes)}</p> : null}
                  </div>
                )}

                {/* Unpaid-release override (payment ≠ production) */}
                {!detail.release.alreadyReleased && detail.release.requiresPaymentOverride && detail.release.blockers.length === 0 && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                    <label className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                      <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                      Authorise unpaid-release override (does not mark the order paid)
                    </label>
                    {override && (
                      <input className={`${inputClass} mt-2`} placeholder="Override reason (required)…" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="flex flex-wrap gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-700">
                  <button
                    className={primaryBtn}
                    disabled={
                      busy || detail.release.alreadyReleased ||
                      !(detail.release.canRelease ||
                        (detail.release.requiresPaymentOverride && detail.release.blockers.length === 0 && override && overrideReason.trim().length > 0))
                    }
                    onClick={() => act("release")}
                  >
                    Approve &amp; Release
                  </button>
                  <button className={subtleBtn} disabled={busy} onClick={() => act("hold")}>Hold</button>
                  <button className={subtleBtn} disabled={busy} onClick={() => act("unhold")}>Return to review</button>
                  <button className={subtleBtn} disabled={busy} onClick={() => act("reject")}>Reject</button>
                </div>
                <div className="flex gap-2">
                  <input className={inputClass} placeholder="Add internal note…" value={note} onChange={(e) => setNote(e.target.value)} />
                  <button className={subtleBtn} disabled={busy || !note.trim()} onClick={() => act("note")}>Add note</button>
                </div>

                {/* Status history */}
                <div>
                  <h3 className="mb-1 font-medium">Status history</h3>
                  <ul className="space-y-1 text-xs text-zinc-500">
                    {detail.history.map((h) => (
                      <li key={String(h.id)}>
                        {dt(h.changed_at)} · {String(h.status_domain)}: {h.from_status ? `${String(h.from_status)} → ` : ""}{String(h.to_status)}
                        {h.reason ? ` (${String(h.reason)})` : ""}{h.notes ? ` — ${String(h.notes)}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="text-xs text-zinc-500">{label}</span>
      <div>{value}</div>
    </div>
  );
}
