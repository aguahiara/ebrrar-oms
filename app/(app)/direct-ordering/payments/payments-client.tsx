"use client";

import { useEffect, useState } from "react";
import type { PaymentStatus } from "@/lib/direct-order-types";
import { PAYMENT_METHOD_OPTIONS } from "@/lib/direct-order-payments";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill } from "../_shared";

type Row = {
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
  fulfilment_method: string;
};
type Summary = {
  totalOrderValue: number;
  totalPaid: number;
  totalOutstanding: number;
  unpaidCount: number;
  partiallyPaidCount: number;
  paidCount: number;
  orderCount: number;
};

const ngn = (n: number) =>
  `₦${Number(n ?? 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const payTone = (s: PaymentStatus) =>
  s === "paid" ? "green" : s === "partially_paid" ? "amber" : s === "payment_pending" ? "red" : "zinc";

export default function PaymentsClient() {
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [paymentStatus, setPaymentStatus] = useState("");
  const [method, setMethod] = useState("");
  const [outstandingOnly, setOutstandingOnly] = useState(false);
  const [releaseStatus, setReleaseStatus] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams();
    if (paymentStatus) qs.set("paymentStatus", paymentStatus);
    if (method) qs.set("method", method);
    if (outstandingOnly) qs.set("outstandingOnly", "true");
    if (releaseStatus) qs.set("releaseStatus", releaseStatus);
    if (search.trim()) qs.set("search", search.trim());
    if (dateFrom) qs.set("paymentDateFrom", dateFrom);
    if (dateTo) qs.set("paymentDateTo", dateTo);
    apiJson<{ rows: Row[]; summary: Summary }>(`/api/direct-ordering/payments?${qs.toString()}`)
      .then((d) => {
        if (!alive) return;
        setRows(d.rows);
        setSummary(d.summary);
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [paymentStatus, method, outstandingOnly, releaseStatus, search, dateFrom, dateTo]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payments &amp; Reconciliation"
        description="Outstanding balances and payment reconciliation for direct orders. Totals reconcile to the immutable ledger. Record and reverse payments from each order in Direct Orders."
      />
      <Banner error={error} success={null} />

      {summary && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Order value" value={ngn(summary.totalOrderValue)} />
          <Stat label="Payments received" value={ngn(summary.totalPaid)} />
          <Stat label="Outstanding" value={ngn(summary.totalOutstanding)} tone="amber" />
          <Stat label="Unpaid" value={String(summary.unpaidCount)} tone="red" />
          <Stat label="Partially paid" value={String(summary.partiallyPaidCount)} tone="amber" />
          <Stat label="Fully paid" value={String(summary.paidCount)} tone="green" />
        </div>
      )}

      <Card>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <label className="text-xs text-zinc-500">
            Payment status
            <select className={inputClass} value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
              <option value="">All</option>
              {["payment_pending", "partially_paid", "paid"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Method
            <select className={inputClass} value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">All</option>
              {PAYMENT_METHOD_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-zinc-500">
            Payment from
            <input type="date" className={inputClass} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </label>
          <label className="text-xs text-zinc-500">
            Payment to
            <input type="date" className={inputClass} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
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
            Search (ref / customer)
            <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="DCO-… / name / txn ref" />
          </label>
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
          <input type="checkbox" checked={outstandingOnly} onChange={(e) => setOutstandingOnly(e.target.checked)} />
          Outstanding balance only
        </label>
      </Card>

      <Card>
        {loading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-zinc-500">No orders match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-zinc-500">
                  <th className="py-1 pr-3">Reference</th>
                  <th className="py-1 pr-3">Customer</th>
                  <th className="py-1 pr-3">Grand total</th>
                  <th className="py-1 pr-3">Paid</th>
                  <th className="py-1 pr-3">Balance</th>
                  <th className="py-1 pr-3">Payment</th>
                  <th className="py-1 pr-3">Latest method</th>
                  <th className="py-1 pr-3">Latest ref</th>
                  <th className="py-1 pr-3">Latest date</th>
                  <th className="py-1 pr-3">Release</th>
                  <th className="py-1 pr-3">Fulfilment</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-zinc-200/60 dark:border-zinc-700/60">
                    <td className="py-1.5 pr-3 font-medium">{r.order_reference}</td>
                    <td className="py-1.5 pr-3">{r.customer_name}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{ngn(r.grand_total)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{ngn(r.amount_paid)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{ngn(r.balance_due)}</td>
                    <td className="py-1.5 pr-3"><Pill tone={payTone(r.payment_status)}>{r.payment_status}</Pill></td>
                    <td className="py-1.5 pr-3">{r.latest_method ?? "—"}</td>
                    <td className="py-1.5 pr-3">{r.latest_reference ?? "—"}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{r.latest_payment_date ?? "—"}</td>
                    <td className="py-1.5 pr-3">{r.released ? <Pill tone="green">Released</Pill> : <Pill tone="zinc">—</Pill>}</td>
                    <td className="py-1.5 pr-3">{r.fulfilment_method}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, tone = "zinc" }: { label: string; value: string; tone?: "zinc" | "green" | "amber" | "red" }) {
  const toneCls =
    tone === "green" ? "text-emerald-600 dark:text-emerald-400"
      : tone === "amber" ? "text-amber-600 dark:text-amber-400"
        : tone === "red" ? "text-red-600 dark:text-red-400"
          : "text-zinc-800 dark:text-zinc-100";
  return (
    <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className={`text-lg font-semibold ${toneCls}`}>{value}</div>
    </div>
  );
}
