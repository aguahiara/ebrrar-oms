"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, Banner, Pill, Card, inputClass, primaryBtn, subtleBtn, apiJson } from "../../_shared";
import {
  EXCEPTION_CATEGORY_LABELS,
  RESOLUTION_OUTCOMES,
  RESOLUTION_OUTCOME_LABELS,
  type ExceptionCategory,
  type ResolutionOutcome,
} from "@/lib/direct-dispatch-status";

type ExceptionRow = {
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
type Batch = { id: string; batch_reference: string; status: string };
type Caps = { resolve: boolean; redispatch: boolean };

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ExceptionsClient({ caps }: { caps: Caps }) {
  const [serviceDay, setServiceDay] = useState(todayIso());
  const [rows, setRows] = useState<ExceptionRow[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [exc, bat] = await Promise.all([
        apiJson<{ exceptions: ExceptionRow[] }>(`/api/direct-ordering/dispatch/exceptions?serviceDay=${serviceDay}`),
        apiJson<{ batches: Batch[] }>(`/api/direct-ordering/dispatch/batches?serviceDay=${serviceDay}`).catch(() => ({ batches: [] })),
      ]);
      setRows(exc.exceptions);
      setBatches(bat.batches.filter((b) => b.status === "draft" || b.status === "ready"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load.");
    }
  }, [serviceDay]);

  useEffect(() => {
    let alive = true;
    apiJson<{ exceptions: ExceptionRow[] }>(`/api/direct-ordering/dispatch/exceptions?serviceDay=${serviceDay}`)
      .then((d) => alive && setRows(d.exceptions))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load."));
    apiJson<{ batches: Batch[] }>(`/api/direct-ordering/dispatch/batches?serviceDay=${serviceDay}`)
      .then((d) => alive && setBatches(d.batches.filter((b) => b.status === "draft" || b.status === "ready")))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [serviceDay]);

  const run = useCallback(
    async (key: string, fn: () => Promise<unknown>) => {
      setBusy(key);
      setError(null);
      try {
        await fn();
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Action failed.");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader title="Delivery Exceptions" description="Resolve failed deliveries and re-dispatch eligible orders." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-zinc-500 dark:text-zinc-400">Service day</span>
          <input type="date" className={inputClass} value={serviceDay} onChange={(e) => setServiceDay(e.target.value)} />
        </label>
        <a className={subtleBtn} href={`/api/direct-ordering/dispatch/exceptions/report?serviceDay=${serviceDay}`} target="_blank" rel="noopener noreferrer">
          Print exception report
        </a>
      </div>

      <Banner error={error} />

      <div className="space-y-3">
        {rows.map((r) => (
          <ExceptionCard key={r.id} r={r} caps={caps} batches={batches} busy={busy} run={run} />
        ))}
        {rows.length === 0 && (
          <Card>
            <p className="text-sm text-zinc-400">No delivery exceptions for this day.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function ExceptionCard({
  r,
  caps,
  batches,
  busy,
  run,
}: {
  r: ExceptionRow;
  caps: Caps;
  batches: Batch[];
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [outcome, setOutcome] = useState<ResolutionOutcome>("re_dispatch");
  const [reason, setReason] = useState("");
  const [batchId, setBatchId] = useState("");
  const k = (a: string) => `${a}:${r.id}`;
  const open = r.status === "open";

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-sm font-semibold">{r.orderReference}</span>
          <span className="ml-2 text-sm text-zinc-700 dark:text-zinc-300">{r.customerName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Pill tone="amber">{EXCEPTION_CATEGORY_LABELS[r.category as ExceptionCategory] ?? r.category}</Pill>
          <Pill tone={open ? "red" : "green"}>{r.status}</Pill>
          {r.managementReviewRequired && <Pill tone="red">mgmt review</Pill>}
          <Pill tone="zinc">dispatch: {r.dispatchStatus}</Pill>
        </div>
      </div>
      {r.details && <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{r.details}</p>}
      {!open && r.resolutionOutcome && (
        <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
          Resolved: {RESOLUTION_OUTCOME_LABELS[r.resolutionOutcome as ResolutionOutcome] ?? r.resolutionOutcome}
          {r.resolutionReason ? ` — ${r.resolutionReason}` : ""}
        </p>
      )}

      {open && caps.resolve && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select className={`${inputClass} !w-44 !py-1 text-xs`} value={outcome} onChange={(e) => setOutcome(e.target.value as ResolutionOutcome)}>
            {RESOLUTION_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {RESOLUTION_OUTCOME_LABELS[o]}
              </option>
            ))}
          </select>
          <input className={`${inputClass} !w-52 !py-1 text-xs`} placeholder="reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button
            className={subtleBtn}
            disabled={!reason.trim() || busy === k("resolve")}
            onClick={() =>
              run(k("resolve"), () =>
                apiJson(`/api/direct-ordering/dispatch/exceptions/${r.id}`, {
                  method: "POST",
                  body: JSON.stringify({ outcome, reason }),
                }),
              )
            }
          >
            Resolve
          </button>
        </div>
      )}

      {r.eligibleForRedispatch && caps.redispatch && r.dispatchStatus !== "delivered" && r.dispatchStatus !== "cancelled" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select className={`${inputClass} !w-52 !py-1 text-xs`} value={batchId} onChange={(e) => setBatchId(e.target.value)}>
            <option value="">Re-dispatch to batch…</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batch_reference}
              </option>
            ))}
          </select>
          <button
            className={primaryBtn}
            disabled={!batchId || busy === k("redispatch")}
            onClick={() =>
              run(k("redispatch"), () =>
                apiJson("/api/direct-ordering/dispatch/redispatch", {
                  method: "POST",
                  body: JSON.stringify({ orderId: r.orderId, newBatchId: batchId }),
                }),
              )
            }
          >
            Re-dispatch
          </button>
        </div>
      )}
    </Card>
  );
}
