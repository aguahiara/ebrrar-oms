"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeader, Banner, Pill, Card, inputClass, primaryBtn, subtleBtn, apiJson } from "../../_shared";

type Batch = {
  id: string;
  batch_reference: string;
  service_date: string;
  status: string;
  route_label: string | null;
  planned_dispatch_time: string | null;
  actual_dispatch_time: string | null;
  order_count: number;
};
type Driver = { id: string; name: string };
type ManifestOrder = { orderId: string; orderReference: string; customerName: string; fulfilmentMethod: string; dispatchStatus: string; packagingStatus: string };

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function BatchesClient() {
  const [serviceDay, setServiceDay] = useState(todayIso());
  const [batches, setBatches] = useState<Batch[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [deliveries, setDeliveries] = useState<ManifestOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [routeLabel, setRouteLabel] = useState("");
  const [driverId, setDriverId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [b, m] = await Promise.all([
        apiJson<{ batches: Batch[] }>(`/api/direct-ordering/dispatch/batches?serviceDay=${serviceDay}`),
        apiJson<{ orders: ManifestOrder[] }>(`/api/direct-ordering/dispatch/manifest?serviceDay=${serviceDay}&method=delivery`),
      ]);
      setBatches(b.batches);
      setDeliveries(m.orders ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load.");
    }
  }, [serviceDay]);

  // Initial + service-day change: fetch inline, setState only in continuations.
  useEffect(() => {
    let alive = true;
    Promise.all([
      apiJson<{ batches: Batch[] }>(`/api/direct-ordering/dispatch/batches?serviceDay=${serviceDay}`),
      apiJson<{ orders: ManifestOrder[] }>(`/api/direct-ordering/dispatch/manifest?serviceDay=${serviceDay}&method=delivery`),
    ])
      .then(([b, m]) => {
        if (!alive) return;
        setBatches(b.batches);
        setDeliveries(m.orders ?? []);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load.");
      });
    return () => {
      alive = false;
    };
  }, [serviceDay]);

  useEffect(() => {
    apiJson<{ drivers: Driver[] }>("/api/direct-ordering/dispatch/drivers?active=1").then((d) => setDrivers(d.drivers)).catch(() => {});
  }, []);

  const create = async () => {
    setBusy("create"); setError(null);
    try {
      await apiJson("/api/direct-ordering/dispatch/batches", {
        method: "POST",
        body: JSON.stringify({ serviceDate: serviceDay, routeLabel: routeLabel || null, driverId: driverId || null }),
      });
      setRouteLabel(""); setDriverId(""); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed."); } finally { setBusy(null); }
  };

  const batchAction = async (id: string, body: Record<string, unknown>) => {
    setBusy(`${body.action}:${id}`); setError(null);
    try {
      await apiJson(`/api/direct-ordering/dispatch/batches/${id}`, { method: "POST", body: JSON.stringify(body) });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed."); } finally { setBusy(null); }
  };

  const dispatch = async (id: string) => {
    try {
      await apiJson(`/api/direct-ordering/dispatch/batches/${id}`, { method: "POST", body: JSON.stringify({ action: "dispatch" }) });
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed.";
      if (/verified/i.test(msg)) {
        const reason = window.prompt(`${msg}\n\nEnter an override reason to dispatch anyway:`);
        if (reason && reason.trim()) {
          setBusy(`dispatch:${id}`);
          try {
            await apiJson(`/api/direct-ordering/dispatch/batches/${id}`, { method: "POST", body: JSON.stringify({ action: "dispatch", override: true, overrideReason: reason }) });
            await load();
          } catch (e2) { setError(e2 instanceof Error ? e2.message : "Failed."); } finally { setBusy(null); }
        }
      } else {
        setError(msg);
      }
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <PageHeader title="Dispatch Batches" description="Group delivery orders for dispatch by zone, route or driver." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-zinc-500 dark:text-zinc-400">Service day</span>
          <input type="date" className={inputClass} value={serviceDay} onChange={(e) => setServiceDay(e.target.value)} />
        </label>
        <input className={`${inputClass} !w-40`} placeholder="Route label" value={routeLabel} onChange={(e) => setRouteLabel(e.target.value)} />
        <select className={`${inputClass} !w-44`} value={driverId} onChange={(e) => setDriverId(e.target.value)}>
          <option value="">Driver (optional)</option>
          {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <button className={primaryBtn} disabled={busy === "create"} onClick={() => void create()}>Create batch</button>
      </div>

      <Banner error={error} />

      <div className="space-y-3">
        {batches.map((b) => (
          <Card key={b.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono text-sm font-semibold">{b.batch_reference}</span>
                {b.route_label && <span className="ml-2 text-sm text-zinc-500">{b.route_label}</span>}
                <span className="ml-2 text-xs text-zinc-400">{b.order_count} order(s)</span>
              </div>
              <div className="flex items-center gap-2">
                <Pill tone={b.status === "dispatched" ? "green" : b.status === "cancelled" ? "red" : "amber"}>{b.status}</Pill>
                <Link className={subtleBtn} href={`/direct-ordering/dispatch/run-sheet/${b.id}`}>Run sheet</Link>
                {b.status !== "dispatched" && b.status !== "cancelled" && (
                  <button className={primaryBtn} disabled={b.order_count === 0 || busy === `dispatch:${b.id}`} onClick={() => void dispatch(b.id)}>Dispatch</button>
                )}
              </div>
            </div>
            {b.status !== "dispatched" && b.status !== "cancelled" && (
              <>
                <AddOrder
                  deliveries={deliveries.filter((o) => o.fulfilmentMethod === "delivery")}
                  onAdd={(orderId) => void batchAction(b.id, { action: "addOrder", orderId })}
                />
                {b.order_count > 1 && <SequencePanel batchId={b.id} onChanged={() => void load()} />}
              </>
            )}
            {b.actual_dispatch_time && (
              <p className="mt-1 text-xs text-zinc-400">Dispatched at {b.actual_dispatch_time}</p>
            )}
          </Card>
        ))}
        {batches.length === 0 && <p className="text-sm text-zinc-400">No batches for this day.</p>}
      </div>
    </div>
  );
}

type BatchOrder = { orderId: string; orderReference: string; customerName: string; sequence: number | null; packagingStatus: string; dispatchStatus: string };

function SequencePanel({ batchId, onChanged }: { batchId: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [orders, setOrders] = useState<BatchOrder[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiJson<{ orders: BatchOrder[] }>(`/api/direct-ordering/dispatch/batches/${batchId}/sequence`);
      setOrders(d.orders);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load sequence.");
    }
  }, [batchId]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= orders.length) return;
    const next = [...orders];
    [next[i], next[j]] = [next[j], next[i]];
    setOrders(next);
  };

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      await apiJson(`/api/direct-ordering/dispatch/batches/${batchId}/sequence`, {
        method: "POST",
        body: JSON.stringify({ orderIds: orders.map((o) => o.orderId) }),
      });
      await load();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save sequence.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2">
      <button className={subtleBtn} onClick={toggle}>{open ? "Hide sequence" : "Sequence deliveries"}</button>
      {open && (
        <div className="mt-2 space-y-1 rounded-lg bg-zinc-50 p-2 dark:bg-zinc-800/50">
          {err && <p className="text-xs text-red-600">{err}</p>}
          {orders.map((o, i) => (
            <div key={o.orderId} className="flex items-center justify-between gap-2 text-xs">
              <span>
                <span className="mr-2 font-mono text-zinc-400">{i + 1}.</span>
                {o.orderReference} — {o.customerName}
              </span>
              <span className="flex gap-1">
                <button className={subtleBtn} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className={subtleBtn} disabled={i === orders.length - 1} onClick={() => move(i, 1)}>↓</button>
              </span>
            </div>
          ))}
          <button className={primaryBtn} disabled={saving || orders.length < 2} onClick={() => void save()}>Save sequence</button>
        </div>
      )}
    </div>
  );
}

function AddOrder({ deliveries, onAdd }: { deliveries: ManifestOrder[]; onAdd: (orderId: string) => void }) {
  const [orderId, setOrderId] = useState("");
  return (
    <div className="mt-3 flex items-center gap-2">
      <select className={`${inputClass} !w-auto !py-1 text-xs`} value={orderId} onChange={(e) => setOrderId(e.target.value)}>
        <option value="">Add delivery order…</option>
        {deliveries.map((o) => (
          <option key={o.orderId} value={o.orderId}>
            {o.orderReference} — {o.customerName} ({o.packagingStatus})
          </option>
        ))}
      </select>
      <button className={subtleBtn} disabled={!orderId} onClick={() => { if (orderId) { onAdd(orderId); setOrderId(""); } }}>Add</button>
    </div>
  );
}
