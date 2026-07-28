"use client";

import { useEffect, useMemo, useState } from "react";
import type { MenuComponent, ComponentType, OperationalTreatment } from "@/lib/direct-order-types";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill, primaryBtn, subtleBtn } from "../_shared";

const CATEGORIES: ComponentType[] = ["side", "drink", "extra"];
const TREATMENTS: OperationalTreatment[] = ["kitchen_line", "protein_line", "addon_summary"];
const UNITS = ["Scoops", "Grams", "Slices", "Pieces", "Each"] as const;

const TREATMENT_LABEL: Record<OperationalTreatment, { label: string; tone: "green" | "blue" | "amber" }> = {
  kitchen_line: { label: "Kitchen line", tone: "green" },
  protein_line: { label: "Protein", tone: "blue" },
  addon_summary: { label: "Add-on summary", tone: "amber" },
};

type Row = {
  _key: string;
  id?: string;
  component_type: ComponentType;
  name: string;
  description: string;
  default_unit: string;
  default_operational_treatment: OperationalTreatment;
  status: "active" | "inactive";
  sort_order: number;
};

const toRow = (c: MenuComponent): Row => ({
  _key: c.id,
  id: c.id,
  component_type: c.component_type,
  name: c.name,
  description: c.description ?? "",
  default_unit: c.default_unit,
  default_operational_treatment: c.default_operational_treatment,
  status: c.status,
  sort_order: c.sort_order,
});

export default function MenuComponentsClient() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<"" | ComponentType>("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    apiJson<MenuComponent[]>("/api/direct-ordering/menu-components")
      .then((data) => {
        if (!alive) return;
        setRows(data.map(toRow));
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load components.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  const visible = useMemo(
    () =>
      rows.filter(
        (r) => (!filterCat || r.component_type === filterCat) && (!activeOnly || r.status === "active"),
      ),
    [rows, filterCat, activeOnly],
  );

  function update(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }
  function addRow() {
    const maxSort = rows.reduce((m, r) => Math.max(m, r.sort_order), 0);
    setRows((prev) => [
      ...prev,
      { _key: crypto.randomUUID(), component_type: "side", name: "", description: "", default_unit: "Each", default_operational_treatment: "kitchen_line", status: "active", sort_order: maxSort + 10 },
    ]);
  }

  async function save(row: Row) {
    setError(null);
    setSuccess(null);
    setBusy(row._key);
    try {
      const body = {
        component_type: row.component_type,
        name: row.name,
        description: row.description || null,
        default_unit: row.default_unit,
        default_operational_treatment: row.default_operational_treatment,
        sort_order: Number(row.sort_order) || 0,
      };
      if (row.id) {
        await apiJson(`/api/direct-ordering/menu-components/${row.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await apiJson("/api/direct-ordering/menu-components", { method: "POST", body: JSON.stringify(body) });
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
      const body = row.status === "active" ? { deactivate: true } : { status: "active" };
      await apiJson(`/api/direct-ordering/menu-components/${row.id}`, { method: "PATCH", body: JSON.stringify(body) });
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Menu Components"
        description="Structured retail add-ons the main menu does not provide: Sides, Drinks and Extras. Main, Soup, Protein and Swallow are sourced from the existing menu. Every category is independently orderable — no mandatory-meal rule."
      />
      <Banner error={error} success={success} />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <select className={`${inputClass} w-auto`} value={filterCat} onChange={(e) => setFilterCat(e.target.value as "" | ComponentType)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Active only
          </label>
        </div>
        {loading ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
                  <th className="pb-2 pr-3">Category</th>
                  <th className="pb-2 pr-3">Name</th>
                  <th className="pb-2 pr-3">Unit</th>
                  <th className="pb-2 pr-3">Operational treatment</th>
                  <th className="pb-2 pr-3">Order</th>
                  <th className="pb-2 pr-3">Status</th>
                  <th className="pb-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {visible.map((r) => (
                  <tr key={r._key}>
                    <td className="py-2 pr-3">
                      <select className={`${inputClass} w-auto`} value={r.component_type} onChange={(e) => update(r._key, { component_type: e.target.value as ComponentType })}>
                        {CATEGORIES.map((c) => (<option key={c} value={c}>{c}</option>))}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <input className={inputClass} value={r.name} onChange={(e) => update(r._key, { name: e.target.value })} placeholder="e.g. Bottled Water" />
                    </td>
                    <td className="py-2 pr-3">
                      <select className={`${inputClass} w-auto`} value={r.default_unit} onChange={(e) => update(r._key, { default_unit: e.target.value })}>
                        {UNITS.map((u) => (<option key={u} value={u}>{u}</option>))}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <select className={`${inputClass} w-auto`} value={r.default_operational_treatment} onChange={(e) => update(r._key, { default_operational_treatment: e.target.value as OperationalTreatment })}>
                          {TREATMENTS.map((t) => (<option key={t} value={t}>{TREATMENT_LABEL[t].label}</option>))}
                        </select>
                        <Pill tone={TREATMENT_LABEL[r.default_operational_treatment].tone}>{TREATMENT_LABEL[r.default_operational_treatment].label}</Pill>
                      </div>
                    </td>
                    <td className="py-2 pr-3 w-20">
                      <input type="number" className={inputClass} value={r.sort_order} onChange={(e) => update(r._key, { sort_order: Number(e.target.value) })} />
                    </td>
                    <td className="py-2 pr-3"><Pill tone={r.status === "active" ? "green" : "zinc"}>{r.status}</Pill></td>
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
                {visible.length === 0 && (
                  <tr><td colSpan={7} className="py-4 text-center text-zinc-500">No components.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4">
          <button className={primaryBtn} onClick={addRow}>+ Add component</button>
        </div>
      </Card>
    </div>
  );
}
