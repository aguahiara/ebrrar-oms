"use client";

import { useCallback, useEffect, useState } from "react";
import {
  PageHeader,
  Banner,
  Pill,
  Card,
  inputClass,
  primaryBtn,
  subtleBtn,
  apiJson,
} from "../_shared";

// ─── Types mirrored from lib/direct-manifest-build.ts ─────────────────────────
type ComponentLine = { componentType: string; name: string; perItem: number; total: number; cut: string | null; size: string | null; subtype: string | null };
type ManifestItem = { itemType: string; name: string; quantity: number; contents: ComponentLine[] };
type Protein = { type: string; label: string; total: number };
type OperationalLine = { meal: string; side: string | null; swallow: string | null; quantity: number; proteins: Protein[]; notes: string | null };
type Outstanding = { outstanding: boolean; balanceDue: number; label: string };
type Order = {
  orderId: string;
  orderReference: string;
  customerName: string;
  mobileNormalized: string;
  fulfilmentMethod: "pickup" | "delivery";
  deliveryZone: string | null;
  deliveryAddress: string | null;
  pickupIndicator: boolean;
  source: string;
  manifestItems: ManifestItem[];
  operational: OperationalLine[];
  addons: ComponentLine[];
  packagingNotes: string | null;
  customerNotes: string | null;
  internalNotes: string | null;
  paymentStatus: string;
  outstanding: Outstanding;
  packagingStatus: string;
  dispatchStatus: string;
  driverName: string | null;
  batchReference: string | null;
  routeLabel: string | null;
  packageCount: number | null;
};
type Group = { key: string; deliveryZone: string | null; routeOrDriver: string | null; orders: Order[] };
type Grouped = { serviceDate: string | null; deliveryGroups: Group[]; pickupGroup: Order[]; totalOrders: number };
type ManifestResult = { serviceDate: string; released: boolean; grouped: Grouped; orders: Order[] };
type Driver = { id: string; name: string; mobile: string | null; active: boolean };

type Caps = { packaging: boolean; assign: boolean; confirm: boolean; dispatch: boolean };

const PKG_NEXT: Record<string, { to: string; label: string } | null> = {
  pending: { to: "in_preparation", label: "Start preparation" },
  in_preparation: { to: "packed", label: "Mark packed" },
  packed: { to: "verified", label: "Mark verified" },
  verified: { to: "ready_for_dispatch", label: "Ready for dispatch" },
  ready_for_dispatch: { to: "handed_over", label: "Handed over" },
  handed_over: null,
};

const SEQUENCE = [
  "Submitted",
  "Payment / override",
  "Approved for production",
  "Batch & lines created",
  "Day released",
  "Kitchen quantities",
  "Packaging manifest",
  "Prepared",
  "Assigned pickup/delivery",
  "Dispatched / ready",
  "Delivered / collected",
];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ManifestClient({ caps }: { caps: Caps }) {
  const [serviceDay, setServiceDay] = useState(todayIso());
  const [result, setResult] = useState<ManifestResult | null>(null);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Imperative reload for the Refresh button and post-action refresh. Runs from
  // event handlers (outside an effect), so setState here is fine.
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<ManifestResult>(
        `/api/direct-ordering/dispatch/manifest?serviceDay=${serviceDay}`,
      );
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load manifest.");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [serviceDay]);

  // Initial + service-day change: fetch inline, only setState in continuations.
  useEffect(() => {
    let alive = true;
    apiJson<ManifestResult>(`/api/direct-ordering/dispatch/manifest?serviceDay=${serviceDay}`)
      .then((d) => {
        if (!alive) return;
        setResult(d);
        setError(null);
      })
      .catch((e) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Failed to load manifest.");
        setResult(null);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [serviceDay]);

  useEffect(() => {
    if (!caps.assign) return;
    apiJson<{ drivers: Driver[] }>("/api/direct-ordering/dispatch/drivers?active=1")
      .then((d) => setDrivers(d.drivers))
      .catch(() => setDrivers([]));
  }, [caps.assign]);

  const act = useCallback(
    async (key: string, body: Record<string, unknown>) => {
      setBusy(key);
      setError(null);
      try {
        await apiJson("/api/direct-ordering/dispatch/actions", {
          method: "POST",
          body: JSON.stringify(body),
        });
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
    <div className="mx-auto max-w-6xl px-4 py-6">
      <PageHeader
        title="Direct Packaging Manifest"
        description="Released direct customer orders, prepared and dispatched from operational production data."
      />

      {/* Operational sequence (explicit) */}
      <div className="mb-4 flex flex-wrap items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {SEQUENCE.map((s, i) => (
          <span key={s} className="flex items-center gap-1">
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 dark:bg-zinc-800">{i + 1}. {s}</span>
            {i < SEQUENCE.length - 1 && <span aria-hidden>→</span>}
          </span>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-zinc-500 dark:text-zinc-400">Service day</span>
          <input type="date" className={inputClass} value={serviceDay} onChange={(e) => setServiceDay(e.target.value)} />
        </label>
        <button className={subtleBtn} onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      <Banner error={error} />

      {result && !result.released && (
        <Card>
          <p className="text-sm text-amber-700 dark:text-amber-400">
            This day has not been released for the Direct Customers dashboard yet. The packaging manifest
            becomes available only after the day is released (operational sequence step 5). Approving an order
            for production is not the same as dispatching it.
          </p>
        </Card>
      )}

      {result && result.released && result.grouped.totalOrders === 0 && (
        <Card>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No released direct orders for this day.</p>
        </Card>
      )}

      {result && result.released && result.grouped.totalOrders > 0 && (
        <div className="space-y-6">
          {result.grouped.deliveryGroups.map((g) => (
            <section key={g.key}>
              <h2 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                Delivery · {g.deliveryZone ?? "Unzoned"}
                {g.routeOrDriver ? ` · ${g.routeOrDriver}` : " · Unassigned"}{" "}
                <span className="text-zinc-400">({g.orders.length})</span>
              </h2>
              <div className="space-y-3">
                {g.orders.map((o) => (
                  <OrderCard key={o.orderId} o={o} caps={caps} drivers={drivers} busy={busy} act={act} />
                ))}
              </div>
            </section>
          ))}

          {result.grouped.pickupGroup.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                Pickup <span className="text-zinc-400">({result.grouped.pickupGroup.length})</span>
              </h2>
              <div className="space-y-3">
                {result.grouped.pickupGroup.map((o) => (
                  <OrderCard key={o.orderId} o={o} caps={caps} drivers={drivers} busy={busy} act={act} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function pkgTone(s: string): "green" | "amber" | "blue" | "zinc" {
  if (s === "verified" || s === "ready_for_dispatch" || s === "handed_over") return "green";
  if (s === "packed") return "blue";
  if (s === "in_preparation") return "amber";
  return "zinc";
}

function OrderCard({
  o,
  caps,
  drivers,
  busy,
  act,
}: {
  o: Order;
  caps: Caps;
  drivers: Driver[];
  busy: string | null;
  act: (key: string, body: Record<string, unknown>) => Promise<void>;
}) {
  const [driverId, setDriverId] = useState("");
  const [recipient, setRecipient] = useState("");
  const next = PKG_NEXT[o.packagingStatus];
  const isPickup = o.fulfilmentMethod === "pickup";
  const k = (a: string) => `${a}:${o.orderId}`;

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">{o.orderReference}</span>
          <span className="ml-2 text-sm text-zinc-700 dark:text-zinc-300">{o.customerName}</span>
          <span className="ml-2 text-xs text-zinc-400">{o.mobileNormalized}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill tone="blue">{o.source}</Pill>
          <Pill tone={isPickup ? "zinc" : "green"}>{isPickup ? "Pickup" : "Delivery"}</Pill>
          <Pill tone={pkgTone(o.packagingStatus)}>pkg: {o.packagingStatus}</Pill>
          <Pill tone="zinc">dispatch: {o.dispatchStatus}</Pill>
          {o.outstanding.outstanding ? (
            <Pill tone="red">⚠ {o.outstanding.label} · ₦{o.outstanding.balanceDue.toLocaleString()}</Pill>
          ) : (
            <Pill tone="green">{o.outstanding.label}</Pill>
          )}
        </div>
      </div>

      {!isPickup && (
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          {o.deliveryZone ?? "Unzoned"} · {o.deliveryAddress ?? "no address"}
          {o.driverName ? ` · driver: ${o.driverName}` : ""}
          {o.batchReference ? ` · batch: ${o.batchReference}` : ""}
        </p>
      )}

      {/* Items (customer intent) */}
      <ul className="mt-2 space-y-1 text-sm">
        {o.manifestItems.map((it, i) => (
          <li key={i} className="text-zinc-800 dark:text-zinc-200">
            <span className="font-medium">{it.quantity > 1 ? `${it.name} ×${it.quantity}` : it.name}</span>
            {it.contents.length > 0 && (
              <span className="text-zinc-500 dark:text-zinc-400">
                {" — "}
                {it.contents
                  .map((c) => `${c.name}${c.total > 1 ? ` ×${c.total}` : ""}`)
                  .join(", ")}
              </span>
            )}
          </li>
        ))}
      </ul>

      {/* Operational packing (production source) */}
      {o.operational.length > 0 && (
        <div className="mt-2 rounded-lg bg-zinc-50 p-2 text-xs dark:bg-zinc-800/50">
          <span className="font-medium text-zinc-500 dark:text-zinc-400">Packing:</span>{" "}
          {o.operational.map((l, i) => (
            <span key={i} className="text-zinc-700 dark:text-zinc-300">
              {l.meal}
              {l.side ? ` + ${l.side}` : ""}
              {l.swallow ? ` + ${l.swallow}` : ""} ×{l.quantity}
              {l.proteins.length > 0 && ` [${l.proteins.map((p) => `${p.label} ×${p.total}`).join(", ")}]`}
              {i < o.operational.length - 1 ? "; " : ""}
            </span>
          ))}
        </div>
      )}

      {o.addons.length > 0 && (
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Drinks/extras: {o.addons.map((a) => `${a.name} ×${a.total}`).join(", ")}
        </p>
      )}
      {(o.customerNotes || o.packagingNotes || o.internalNotes) && (
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          {o.customerNotes && <>Customer: {o.customerNotes} </>}
          {o.packagingNotes && <>· Packaging: {o.packagingNotes} </>}
          {o.internalNotes && <>· Internal: {o.internalNotes}</>}
        </p>
      )}

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {caps.packaging && next && (
          <button className={subtleBtn} disabled={busy === k("packaging")} onClick={() => void act(k("packaging"), { action: "packaging", orderId: o.orderId, to: next.to })}>
            {next.label}
          </button>
        )}

        {!isPickup && caps.assign && o.dispatchStatus !== "delivered" && o.dispatchStatus !== "cancelled" && (
          <span className="flex items-center gap-1">
            <select className={`${inputClass} !w-auto !py-1 text-xs`} value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">Assign driver…</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <button className={subtleBtn} disabled={!driverId || busy === k("assign")} onClick={() => void act(k("assign"), { action: "assign", orderId: o.orderId, driverId })}>
              Assign
            </button>
          </span>
        )}

        {!isPickup && caps.confirm && o.dispatchStatus === "dispatched" && (
          <>
            <input className={`${inputClass} !w-auto !py-1 text-xs`} placeholder="recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            <button className={primaryBtn} disabled={busy === k("delivered")} onClick={() => void act(k("delivered"), { action: "delivered", orderId: o.orderId, recipient: recipient || null })}>
              Delivered
            </button>
            <button className={subtleBtn} disabled={busy === k("failed")} onClick={() => {
              const reason = window.prompt("Failure reason (required):");
              if (reason && reason.trim()) void act(k("failed"), { action: "failed", orderId: o.orderId, reason });
            }}>
              Failed
            </button>
          </>
        )}

        {isPickup && caps.dispatch && (o.dispatchStatus === "pending" || o.dispatchStatus === "preparing") && (
          <button className={subtleBtn} disabled={busy === k("pickupReady")} onClick={() => void act(k("pickupReady"), { action: "pickupReady", orderId: o.orderId })}>
            Mark ready for pickup
          </button>
        )}
        {isPickup && caps.confirm && o.dispatchStatus === "ready_for_pickup" && (
          <>
            <input className={`${inputClass} !w-auto !py-1 text-xs`} placeholder="collected by" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            <button className={primaryBtn} disabled={busy === k("pickupCollected")} onClick={() => void act(k("pickupCollected"), { action: "pickupCollected", orderId: o.orderId, recipient: recipient || null })}>
              Collected
            </button>
          </>
        )}

        {!isPickup && (
          <a
            className={subtleBtn}
            href={`/api/direct-ordering/dispatch/delivery-note/${o.orderId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Delivery note
          </a>
        )}
      </div>
    </div>
  );
}
