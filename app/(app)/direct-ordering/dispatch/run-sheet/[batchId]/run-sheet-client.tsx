"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, Banner, Pill, inputClass, primaryBtn, subtleBtn, apiJson } from "../../../_shared";
import { EXCEPTION_CATEGORIES, EXCEPTION_CATEGORY_LABELS, type ExceptionCategory } from "@/lib/direct-dispatch-status";

type Stop = {
  sequence: number | null;
  orderId: string;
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
type RunSheet = {
  batchReference: string;
  serviceDate: string;
  driverName: string | null;
  vehicleRegistration: string | null;
  routeOrZone: string | null;
  plannedDispatchTime: string | null;
  actualDispatchTime: string | null;
  status: string;
  stops: Stop[];
};
type Caps = { confirm: boolean; exception: boolean; collection: boolean };

export default function RunSheetClient({ batchId, caps }: { batchId: string; caps: Caps }) {
  const [rs, setRs] = useState<RunSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRs(await apiJson<RunSheet>(`/api/direct-ordering/dispatch/run-sheet/${batchId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load run sheet.");
    }
  }, [batchId]);

  useEffect(() => {
    let alive = true;
    apiJson<RunSheet>(`/api/direct-ordering/dispatch/run-sheet/${batchId}`)
      .then((d) => alive && setRs(d))
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load run sheet.");
      });
    return () => {
      alive = false;
    };
  }, [batchId]);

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
    <div className="mx-auto max-w-2xl px-4 py-6">
      <PageHeader title="Driver Run Sheet" description="Deliveries in sequence for this dispatch batch." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {rs && (
          <>
            <Pill tone="blue">{rs.batchReference}</Pill>
            <Pill tone="zinc">{rs.serviceDate}</Pill>
            {rs.driverName && <Pill tone="green">Driver: {rs.driverName}</Pill>}
            {rs.vehicleRegistration && <Pill tone="zinc">{rs.vehicleRegistration}</Pill>}
            {rs.routeOrZone && <Pill tone="zinc">{rs.routeOrZone}</Pill>}
          </>
        )}
        <a className={subtleBtn} href={`/api/direct-ordering/dispatch/run-sheet/${batchId}?format=html`} target="_blank" rel="noopener noreferrer">
          Print run sheet
        </a>
      </div>

      <Banner error={error} />

      <div className="space-y-3">
        {rs?.stops.map((s) => (
          <StopCard key={s.orderId} s={s} caps={caps} busy={busy} run={run} />
        ))}
        {rs && rs.stops.length === 0 && <p className="text-sm text-zinc-400">No stops in this batch.</p>}
      </div>
    </div>
  );
}

function StopCard({
  s,
  caps,
  busy,
  run,
}: {
  s: Stop;
  caps: Caps;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [mode, setMode] = useState<"none" | "fail" | "collect">("none");
  const [recipient, setRecipient] = useState("");
  const [category, setCategory] = useState<ExceptionCategory>("customer_unavailable");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(s.amountToCollect > 0 ? String(s.amountToCollect) : "");
  const [method, setMethod] = useState<"cash" | "pos" | "bank_transfer">("cash");
  const [reference, setReference] = useState("");
  const k = (a: string) => `${a}:${s.orderId}`;
  const mapHref = s.address ? `https://maps.google.com/?q=${encodeURIComponent(s.address)}` : null;
  const terminal = ["delivered", "collected", "cancelled"].includes(s.dispatchStatus);

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-full bg-emerald-600 text-xs font-bold text-white">
            {s.sequence ?? "?"}
          </span>
          <span className="font-mono text-sm font-semibold">{s.orderReference}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {s.amountToCollect > 0 ? (
            <Pill tone="red">Collect ₦{s.amountToCollect.toLocaleString()}</Pill>
          ) : (
            <Pill tone="green">{s.paymentStatus}</Pill>
          )}
          <Pill tone={terminal ? "green" : "zinc"}>{s.dispatchStatus}</Pill>
        </div>
      </div>

      <p className="mt-1 text-sm text-zinc-800 dark:text-zinc-200">{s.customerName}</p>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {s.address ?? "no address"}
        {s.deliveryInstructions ? ` · ${s.deliveryInstructions}` : ""}
        {s.packageCount != null ? ` · ${s.packageCount} pkg` : ""}
      </p>
      {s.itemSummary.length > 0 && (
        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">{s.itemSummary.join(", ")}</p>
      )}
      {s.exceptionNote && <p className="mt-1 text-xs text-red-600">⚠ {s.exceptionNote}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {s.mobile && (
          <a className={subtleBtn} href={`tel:${s.mobile}`}>
            📞 Call
          </a>
        )}
        {mapHref && (
          <a className={subtleBtn} href={mapHref} target="_blank" rel="noopener noreferrer">
            🗺 Map
          </a>
        )}
        {!terminal && caps.collection && (
          <button className={subtleBtn} onClick={() => setMode(mode === "collect" ? "none" : "collect")}>
            Collect
          </button>
        )}
        {!terminal && caps.confirm && (
          <button
            className={primaryBtn}
            disabled={busy === k("delivered")}
            onClick={() =>
              run(k("delivered"), () =>
                apiJson("/api/direct-ordering/dispatch/actions", {
                  method: "POST",
                  body: JSON.stringify({ action: "delivered", orderId: s.orderId, recipient: recipient || null }),
                }),
              )
            }
          >
            Delivered
          </button>
        )}
        {!terminal && caps.exception && (
          <button className={subtleBtn} onClick={() => setMode(mode === "fail" ? "none" : "fail")}>
            Failed
          </button>
        )}
        {!terminal && caps.confirm && (
          <input
            className={`${inputClass} !w-32 !py-1 text-xs`}
            placeholder="recipient"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        )}
      </div>

      {mode === "fail" && caps.exception && (
        <div className="mt-3 space-y-2 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <select className={`${inputClass} text-sm`} value={category} onChange={(e) => setCategory(e.target.value as ExceptionCategory)}>
            {EXCEPTION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {EXCEPTION_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
          <input className={inputClass} placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button
            className={primaryBtn}
            disabled={!reason.trim() || busy === k("fail")}
            onClick={() =>
              run(k("fail"), async () => {
                await apiJson("/api/direct-ordering/dispatch/exceptions", {
                  method: "POST",
                  body: JSON.stringify({ orderId: s.orderId, category, reason }),
                });
                setMode("none");
              })
            }
          >
            Record failure
          </button>
        </div>
      )}

      {mode === "collect" && caps.collection && (
        <div className="mt-3 space-y-2 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <div className="flex flex-wrap gap-2">
            <input className={`${inputClass} !w-28`} placeholder="amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <select className={`${inputClass} !w-32`} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
              <option value="cash">Cash</option>
              <option value="pos">POS</option>
              <option value="bank_transfer">Transfer</option>
            </select>
            <input className={`${inputClass} !w-32`} placeholder="reference" value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
            <span>Record collection{caps.confirm ? " and mark delivered" : ""}.</span>
          </label>
          <button
            className={primaryBtn}
            disabled={!amount || busy === k("collect")}
            onClick={() =>
              run(k("collect"), async () => {
                await apiJson("/api/direct-ordering/dispatch/collection", {
                  method: "POST",
                  body: JSON.stringify({
                    orderId: s.orderId,
                    amount: Number(amount),
                    method,
                    reference: reference || null,
                    alsoMarkDelivered: caps.confirm,
                    recipient: recipient || null,
                  }),
                });
                setMode("none");
              })
            }
          >
            Record collection
          </button>
        </div>
      )}
    </div>
  );
}
