"use client";

import { useEffect, useState } from "react";
import type { DeliveryZone } from "@/lib/direct-order-types";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill, primaryBtn, subtleBtn } from "../_shared";

type Row = {
  _key: string;
  id?: string;
  name: string;
  description: string;
  default_delivery_charge: number;
  status: "active" | "inactive";
  sort_order: number;
};

const toRow = (z: DeliveryZone): Row => ({
  _key: z.id,
  id: z.id,
  name: z.name,
  description: z.description ?? "",
  default_delivery_charge: z.default_delivery_charge,
  status: z.status,
  sort_order: z.sort_order,
});

export default function DeliveryZonesClient() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    apiJson<DeliveryZone[]>("/api/direct-ordering/delivery-zones")
      .then((data) => {
        if (!alive) return;
        setRows(data.map(toRow));
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load zones.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  function update(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }

  function addRow() {
    const maxSort = rows.reduce((m, r) => Math.max(m, r.sort_order), 0);
    setRows((prev) => [
      ...prev,
      { _key: crypto.randomUUID(), name: "", description: "", default_delivery_charge: 0, status: "active", sort_order: maxSort + 10 },
    ]);
  }

  async function save(row: Row) {
    setError(null);
    setSuccess(null);
    setBusy(row._key);
    try {
      const body = {
        name: row.name,
        description: row.description || null,
        default_delivery_charge: Number(row.default_delivery_charge),
        sort_order: Number(row.sort_order) || 0,
      };
      if (row.id) {
        await apiJson(`/api/direct-ordering/delivery-zones/${row.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await apiJson("/api/direct-ordering/delivery-zones", { method: "POST", body: JSON.stringify(body) });
      }
      setSuccess(`Saved "${row.name}".`);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleActive(row: Row) {
    if (!row.id) return;
    setBusy(row._key);
    setError(null);
    try {
      if (row.status === "active") {
        await apiJson(`/api/direct-ordering/delivery-zones/${row.id}`, { method: "PATCH", body: JSON.stringify({ deactivate: true }) });
      } else {
        await apiJson(`/api/direct-ordering/delivery-zones/${row.id}`, { method: "PATCH", body: JSON.stringify({ status: "active" }) });
      }
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Delivery Zones"
        description="Configure delivery areas and their fees. Fees are entered by staff — none are pre-set. Deactivate rather than delete referenced zones."
      />
      <Banner error={error} success={success} />
      <Card>
        {loading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
                  <th className="pb-2 pr-3">Zone name</th>
                  <th className="pb-2 pr-3">Description</th>
                  <th className="pb-2 pr-3">Delivery fee (₦)</th>
                  <th className="pb-2 pr-3">Order</th>
                  <th className="pb-2 pr-3">Status</th>
                  <th className="pb-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {rows.map((r) => (
                  <tr key={r._key}>
                    <td className="py-2 pr-3">
                      <input className={inputClass} value={r.name} onChange={(e) => update(r._key, { name: e.target.value })} placeholder="e.g. Lekki Phase 1" />
                    </td>
                    <td className="py-2 pr-3">
                      <input className={inputClass} value={r.description} onChange={(e) => update(r._key, { description: e.target.value })} />
                    </td>
                    <td className="py-2 pr-3">
                      <input type="number" min={0} step="0.01" className={inputClass} value={r.default_delivery_charge} onChange={(e) => update(r._key, { default_delivery_charge: Number(e.target.value) })} />
                    </td>
                    <td className="py-2 pr-3 w-20">
                      <input type="number" className={inputClass} value={r.sort_order} onChange={(e) => update(r._key, { sort_order: Number(e.target.value) })} />
                    </td>
                    <td className="py-2 pr-3">
                      <Pill tone={r.status === "active" ? "green" : "zinc"}>{r.status}</Pill>
                    </td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <button className={subtleBtn} disabled={busy === r._key} onClick={() => save(r)}>Save</button>
                        {r.id && (
                          <button className={subtleBtn} disabled={busy === r._key} onClick={() => toggleActive(r)}>
                            {r.status === "active" ? "Deactivate" : "Activate"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={6} className="py-4 text-center text-zinc-500">No delivery zones yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4">
          <button className={primaryBtn} onClick={addRow}>+ Add zone</button>
        </div>
      </Card>
    </div>
  );
}
