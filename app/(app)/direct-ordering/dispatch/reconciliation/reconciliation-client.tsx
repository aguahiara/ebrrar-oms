"use client";

import { useEffect, useState } from "react";
import { PageHeader, Banner, Pill, Card, inputClass, subtleBtn, apiJson } from "../../_shared";

type Row = {
  driverName: string | null;
  batchReference: string | null;
  orderReference: string;
  customerName: string;
  amountExpected: number;
  amountCollected: number;
  methods: string[];
  lastCollectionAt: string | null;
  ledgerStatus: string;
  variance: number;
  reconciliationStatus: "reconciled" | "outstanding" | "over";
};
type Totals = {
  expected: number;
  collected: number;
  outstanding: number;
  cash: number;
  pos: number;
  transfer: number;
  unresolvedVariances: number;
};
type Recon = { serviceDate: string; rows: Row[]; totals: Totals };

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const ngn = (n: number) => `₦${(n || 0).toLocaleString()}`;

export default function ReconciliationClient() {
  const [serviceDay, setServiceDay] = useState(todayIso());
  const [recon, setRecon] = useState<Recon | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiJson<Recon>(`/api/direct-ordering/dispatch/reconciliation?serviceDay=${serviceDay}`)
      .then((d) => alive && setRecon(d))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load."));
    return () => {
      alive = false;
    };
  }, [serviceDay]);

  const t = recon?.totals;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <PageHeader title="Collection Reconciliation" description="Pay-on-delivery collections reconciled against the payment ledger." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-zinc-500 dark:text-zinc-400">Service day</span>
          <input type="date" className={inputClass} value={serviceDay} onChange={(e) => setServiceDay(e.target.value)} />
        </label>
        <a className={subtleBtn} href={`/api/direct-ordering/dispatch/reconciliation?serviceDay=${serviceDay}&format=html`} target="_blank" rel="noopener noreferrer">
          Print reconciliation
        </a>
      </div>

      <Banner error={error} />

      {t && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Expected" value={ngn(t.expected)} />
          <Stat label="Collected" value={ngn(t.collected)} />
          <Stat label="Outstanding" value={ngn(t.outstanding)} warn={t.outstanding > 0} />
          <Stat label="Unresolved" value={String(t.unresolvedVariances)} warn={t.unresolvedVariances > 0} />
          <Stat label="Cash" value={ngn(t.cash)} />
          <Stat label="POS" value={ngn(t.pos)} />
          <Stat label="Transfer" value={ngn(t.transfer)} />
        </div>
      )}

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-zinc-500">
                <th className="p-1">Order</th>
                <th className="p-1">Customer</th>
                <th className="p-1">Driver</th>
                <th className="p-1 text-right">Expected</th>
                <th className="p-1 text-right">Collected</th>
                <th className="p-1">Method</th>
                <th className="p-1">Ledger</th>
                <th className="p-1 text-right">Variance</th>
                <th className="p-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {recon?.rows.map((r) => (
                <tr key={r.orderReference} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="p-1 font-mono text-xs">{r.orderReference}</td>
                  <td className="p-1">{r.customerName}</td>
                  <td className="p-1">{r.driverName ?? "—"}</td>
                  <td className="p-1 text-right">{ngn(r.amountExpected)}</td>
                  <td className="p-1 text-right">{ngn(r.amountCollected)}</td>
                  <td className="p-1 text-xs">{r.methods.join(", ") || "—"}</td>
                  <td className="p-1 text-xs">{r.ledgerStatus}</td>
                  <td className={`p-1 text-right ${r.variance > 0 ? "text-red-600" : ""}`}>{ngn(r.variance)}</td>
                  <td className="p-1">
                    <Pill tone={r.reconciliationStatus === "reconciled" ? "green" : r.reconciliationStatus === "over" ? "blue" : "amber"}>
                      {r.reconciliationStatus}
                    </Pill>
                  </td>
                </tr>
              ))}
              {recon && recon.rows.length === 0 && (
                <tr>
                  <td className="p-2 text-zinc-400" colSpan={9}>
                    No delivery orders for this day.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="text-xs text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={`text-lg font-semibold ${warn ? "text-red-600" : "text-zinc-900 dark:text-zinc-100"}`}>{value}</div>
    </div>
  );
}
