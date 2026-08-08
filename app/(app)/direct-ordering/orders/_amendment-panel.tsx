"use client";

import { useCallback, useState } from "react";
import { Pill, inputClass, primaryBtn, subtleBtn, apiJson } from "../_shared";

type ItemRow = { id: string; name_snapshot: string; quantity: number; item_type: string; line_total_snapshot: number; revision_no: number };
export type AmendCaps = { amend: boolean; regenerate: boolean; cancel: boolean; override: boolean; viewRevisions: boolean };

type RevisionHistory = {
  currentRevision: number;
  revisions: Array<{ revisionNo: number; changeKind: string | null; reason: string | null; grandTotalBefore: number | null; grandTotalAfter: number | null; paymentImpact: string | null; productionImpact: boolean; packagingImpact: boolean; newBatchId: string | null; createdAt: string }>;
  itemRevisions: Array<{ revisionNo: number; items: Array<{ name: string; itemType: string; quantity: number; lineTotal: number }> }>;
  latestDiff: {
    added: Array<{ name: string; quantity: number }>;
    removed: Array<{ name: string; quantity: number }>;
    quantityChanged: Array<{ name: string; from: number; to: number }>;
    priceChanged: Array<{ name: string; from: number; to: number }>;
  } | null;
};

const ngn = (n: unknown) => `₦${Number(n ?? 0).toLocaleString()}`;

export default function AmendmentPanel({
  orderId,
  order,
  items,
  delivery,
  caps,
  onChanged,
}: {
  orderId: string;
  order: Record<string, unknown>;
  items: ItemRow[];
  delivery: Record<string, unknown> | null;
  caps: AmendCaps;
  onChanged: () => void;
}) {
  const exploded = order.exploded_at != null;
  const regenRequired = order.regeneration_required === true;
  const financeReview = order.finance_review_required === true;
  const fulfilmentStatus = String(order.fulfilment_status ?? "");
  const dispatchStatus = String((delivery?.dispatch_status as string) ?? "");
  const packagingStatus = String((delivery?.packaging_status as string) ?? "");
  const dispatched = ["dispatched", "in_transit", "delivered", "collected"].includes(dispatchStatus);
  const terminal = ["delivered", "cancelled"].includes(fulfilmentStatus) || dispatchStatus === "delivered" || dispatchStatus === "collected";

  const [amendOpen, setAmendOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.id, i.quantity])));
  const [removed, setRemoved] = useState<Record<string, boolean>>({});
  const [dupes, setDupes] = useState<Array<{ sourceItemId: string; quantity: number; key: string }>>([]);
  const [reason, setReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [history, setHistory] = useState<RevisionHistory | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const run = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      setBusy(key);
      setErr(null);
      setMsg(null);
      try {
        await fn();
        onChanged();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Action failed.");
      } finally {
        setBusy(null);
      }
    },
    [onChanged],
  );

  const submitAmend = () =>
    run("amend", async () => {
      const entries = [
        ...items.filter((i) => !removed[i.id]).map((i) => ({ sourceItemId: i.id, quantity: Math.max(1, qty[i.id] ?? i.quantity) })),
        ...dupes.map((d) => ({ sourceItemId: d.sourceItemId, quantity: Math.max(1, d.quantity) })),
      ];
      if (entries.length === 0) throw new Error("An amended order must keep at least one item.");
      if (!reason.trim()) throw new Error("An amendment reason is required.");
      const res = await apiJson<{ payment_impact: string; regeneration_required: boolean; packaging_reset: boolean; grand_total_after: number }>(
        `/api/direct-ordering/orders/${orderId}/amendments`,
        { method: "POST", body: JSON.stringify({ action: "amend", reason, entries }) },
      );
      const bits = [`New total ${ngn(res.grand_total_after)}`];
      if (res.payment_impact === "overpayment") bits.push("⚠ overpayment — finance review flagged");
      if (res.regeneration_required) bits.push("production regeneration required");
      if (res.packaging_reset) bits.push("packaging reset for re-verification");
      setMsg(bits.join(" · "));
      setAmendOpen(false);
      setDupes([]);
      setRemoved({});
      setReason("");
    });

  const regenerate = () =>
    run("regen", async () => {
      try {
        await apiJson(`/api/direct-ordering/orders/${orderId}/amendments`, { method: "POST", body: JSON.stringify({ action: "regenerate" }) });
        setMsg("Production regenerated — old lines superseded, new batch active.");
      } catch (e) {
        const m = e instanceof Error ? e.message : "";
        if (/override/i.test(m) && caps.override) {
          const r = window.prompt(`${m}\n\nEnter an override reason to regenerate anyway:`);
          if (r && r.trim()) {
            await apiJson(`/api/direct-ordering/orders/${orderId}/amendments`, {
              method: "POST",
              body: JSON.stringify({ action: "regenerate", override: true, overrideReason: r }),
            });
            setMsg("Production regenerated with authorised override.");
            return;
          }
          throw new Error("Override cancelled.");
        }
        throw e;
      }
    });

  const cancel = () =>
    run("cancel", async () => {
      if (!cancelReason.trim()) throw new Error("A cancellation reason is required.");
      if (exploded && !ack) throw new Error("Please acknowledge cancelling a released order.");
      const res = await apiJson<{ soft_deleted_lines?: number; finance_review_required?: boolean }>(
        `/api/direct-ordering/orders/${orderId}/amendments`,
        { method: "POST", body: JSON.stringify({ action: "cancel", reason: cancelReason, acknowledge: ack }) },
      );
      const bits = ["Order cancelled"];
      if (res.soft_deleted_lines) bits.push(`${res.soft_deleted_lines} production line(s) removed`);
      if (res.finance_review_required) bits.push("⚠ finance review flagged (paid order — no auto-refund)");
      setMsg(bits.join(" · "));
    });

  // Revision history is a read — do NOT route it through run() (which reloads the
  // parent detail and would unmount this panel, hiding the history immediately).
  const loadHistory = async () => {
    setBusy("history");
    setErr(null);
    try {
      const h = await apiJson<RevisionHistory>(`/api/direct-ordering/orders/${orderId}/revisions`);
      setHistory(h);
      setShowHistory(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load revision history.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-700">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-medium">Amendments &amp; Revisions</span>
        <Pill tone="zinc">current rev {Math.max(1, ...items.map((i) => i.revision_no))}</Pill>
        {regenRequired && <Pill tone="amber">⚠ regeneration required</Pill>}
        {financeReview && <Pill tone="red">⚠ finance review</Pill>}
        {terminal && <Pill tone="red">terminal — no amendment</Pill>}
        {dispatched && !terminal && <Pill tone="red">dispatched — use exceptions</Pill>}
      </div>

      {err && <p className="mb-2 text-xs text-red-600">{err}</p>}
      {msg && <p className="mb-2 text-xs text-emerald-700 dark:text-emerald-400">{msg}</p>}

      <div className="flex flex-wrap gap-2">
        {caps.amend && !terminal && !dispatched && (
          <button className={subtleBtn} onClick={() => setAmendOpen((v) => !v)}>{amendOpen ? "Close amend" : "Amend order"}</button>
        )}
        {caps.regenerate && regenRequired && (
          <button className={primaryBtn} disabled={busy === "regen"} onClick={regenerate}>Regenerate production</button>
        )}
        {caps.viewRevisions && (
          <button className={subtleBtn} disabled={busy === "history"} onClick={showHistory ? () => setShowHistory(false) : loadHistory}>
            {showHistory ? "Hide history" : "Revision history"}
          </button>
        )}
      </div>

      {/* Amend form */}
      {amendOpen && caps.amend && !terminal && !dispatched && (
        <div className="mt-3 space-y-2 rounded bg-zinc-50 p-3 dark:bg-zinc-800/50">
          {packagingStatus === "verified" && (
            <p className="text-xs text-amber-700 dark:text-amber-400">A production-relevant change will reset packaging verification.</p>
          )}
          {items.map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`flex-1 ${removed[i.id] ? "text-zinc-400 line-through" : ""}`}>{i.name_snapshot} <span className="text-zinc-400">({i.item_type})</span></span>
              <input
                type="number"
                min={1}
                className={`${inputClass} !w-16 !py-1`}
                value={qty[i.id] ?? i.quantity}
                disabled={removed[i.id]}
                onChange={(e) => setQty((q) => ({ ...q, [i.id]: Number(e.target.value) }))}
              />
              <button className={subtleBtn} onClick={() => setDupes((d) => [...d, { sourceItemId: i.id, quantity: 1, key: `${i.id}-${Date.now()}` }])}>+ copy</button>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={!!removed[i.id]} onChange={(e) => setRemoved((r) => ({ ...r, [i.id]: e.target.checked }))} />
                remove
              </label>
            </div>
          ))}
          {dupes.map((d) => (
            <div key={d.key} className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
              <span className="flex-1">+ copy of {items.find((i) => i.id === d.sourceItemId)?.name_snapshot}</span>
              <input type="number" min={1} className={`${inputClass} !w-16 !py-1`} value={d.quantity} onChange={(e) => setDupes((all) => all.map((x) => (x.key === d.key ? { ...x, quantity: Number(e.target.value) } : x)))} />
              <button className={subtleBtn} onClick={() => setDupes((all) => all.filter((x) => x.key !== d.key))}>×</button>
            </div>
          ))}
          <input className={inputClass} placeholder="Amendment reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className={primaryBtn} disabled={busy === "amend" || !reason.trim()} onClick={submitAmend}>Save amendment</button>
        </div>
      )}

      {/* Cancellation */}
      {caps.cancel && !terminal && !dispatched && (
        <div className="mt-3 space-y-2 rounded bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Cancel order</p>
          <input className={inputClass} placeholder="Cancellation reason (required)" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          {exploded && (
            <label className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              I confirm cancelling a released order (removes it from active production; no auto-refund).
            </label>
          )}
          <button className={subtleBtn} disabled={busy === "cancel" || !cancelReason.trim() || (exploded && !ack)} onClick={cancel}>Cancel order</button>
        </div>
      )}

      {/* Revision history */}
      {showHistory && history && (
        <div className="mt-3 space-y-2 rounded bg-zinc-50 p-3 text-xs dark:bg-zinc-800/50">
          <p className="font-medium">Revision history (current rev {history.currentRevision})</p>
          {history.revisions.length === 0 && <p className="text-zinc-400">No amendments recorded.</p>}
          {history.revisions.map((r, i) => (
            <div key={i} className="border-b border-zinc-200/60 pb-1 dark:border-zinc-700/60">
              <span className="font-mono">rev {r.revisionNo}</span> · {r.changeKind} · {r.reason ?? "—"}
              {r.grandTotalBefore != null && r.grandTotalAfter != null && <> · {ngn(r.grandTotalBefore)}→{ngn(r.grandTotalAfter)}</>}
              {r.paymentImpact && r.paymentImpact !== "none" && <span className="text-amber-700 dark:text-amber-400"> · payment: {r.paymentImpact}</span>}
              {r.newBatchId && <span className="text-emerald-700 dark:text-emerald-400"> · regenerated</span>}
            </div>
          ))}
          {history.latestDiff && (
            <div className="pt-1">
              <p className="font-medium">Latest change diff</p>
              {history.latestDiff.added.map((a, i) => <div key={`a${i}`} className="text-emerald-700 dark:text-emerald-400">+ {a.name} ×{a.quantity}</div>)}
              {history.latestDiff.removed.map((a, i) => <div key={`r${i}`} className="text-red-600">− {a.name} ×{a.quantity}</div>)}
              {history.latestDiff.quantityChanged.map((a, i) => <div key={`q${i}`}>~ {a.name}: qty {a.from}→{a.to}</div>)}
              {history.latestDiff.priceChanged.map((a, i) => <div key={`p${i}`}>~ {a.name}: {ngn(a.from)}→{ngn(a.to)}</div>)}
              {history.latestDiff.added.length + history.latestDiff.removed.length + history.latestDiff.quantityChanged.length + history.latestDiff.priceChanged.length === 0 && (
                <div className="text-zinc-400">No item-level change.</div>
              )}
            </div>
          )}
        </div>
      )}

      <p className="mt-2 text-[11px] text-zinc-400">
        The current customer order, historical revisions, and the active production representation are tracked separately. Amendments never edit the payment ledger.
      </p>
    </div>
  );
}
