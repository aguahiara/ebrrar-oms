"use client";

import { useEffect, useMemo, useState } from "react";
import type { ComponentType, DirectCombo, MenuComponent, OperationalTreatment } from "@/lib/direct-order-types";
import { previewComboOperationalTreatment, type ComboComponentTreatment } from "@/lib/combos";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill, primaryBtn, subtleBtn } from "../_shared";
import { MenuItemPicker } from "../_menu-item-picker";

const COMPONENT_TYPES: ComponentType[] = ["main", "soup", "protein", "side", "swallow", "drink", "extra"];
const TREATMENTS: OperationalTreatment[] = ["kitchen_line", "protein_line", "addon_summary"];

const defaultTreatment = (t: ComponentType): OperationalTreatment =>
  t === "protein" ? "protein_line" : t === "drink" || t === "extra" ? "addon_summary" : "kitchen_line";

const TREATMENT_LABEL: Record<ComboComponentTreatment, { label: string; tone: "green" | "blue" | "amber" | "zinc" }> = {
  anchor_kitchen_line: { label: "Anchor kitchen line", tone: "green" },
  other_kitchen_line: { label: "Other kitchen line", tone: "green" },
  protein_attachment: { label: "Protein attachment", tone: "blue" },
  protein_carrier: { label: "Protein carrier", tone: "blue" },
  side: { label: "Side", tone: "zinc" },
  swallow: { label: "Swallow", tone: "zinc" },
  structured_addon: { label: "Structured add-on", tone: "amber" },
};

type BuilderComponent = {
  _key: string;
  component_type: ComponentType;
  name_snapshot: string;
  menu_component_id: string | null;
  menu_item_id: string | null;
  quantity: number;
  operational_treatment: OperationalTreatment;
  is_extra: boolean;
  extra_price: number;
};

const blankComponent = (): BuilderComponent => ({
  _key: crypto.randomUUID(),
  component_type: "main",
  name_snapshot: "",
  menu_component_id: null,
  menu_item_id: null,
  quantity: 1,
  operational_treatment: "kitchen_line",
  is_extra: false,
  extra_price: 0,
});

export default function CombosClient() {
  const [combos, setCombos] = useState<DirectCombo[]>([]);
  const [components, setComponents] = useState<MenuComponent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [rows, setRows] = useState<BuilderComponent[]>([]);

  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiJson<DirectCombo[]>("/api/direct-ordering/combos"),
      apiJson<MenuComponent[]>("/api/direct-ordering/menu-components?active=true"),
    ])
      .then(([cb, mc]) => {
        if (!alive) return;
        setCombos(cb);
        setComponents(mc);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load combos.");
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  const preview = useMemo(
    () =>
      previewComboOperationalTreatment(
        rows.map((r) => ({
          id: r._key,
          component_type: r.component_type,
          operational_treatment: r.operational_treatment,
          name_snapshot: r.name_snapshot || `(${r.component_type})`,
          quantity: Number(r.quantity) || 1,
        })),
      ),
    [rows],
  );

  function resetBuilder() {
    setEditingId(null); setName(""); setDescription(""); setPrice(""); setRows([]);
  }

  function updateRow(key: string, patch: Partial<BuilderComponent>) {
    setRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }
  function setType(key: string, t: ComponentType) {
    updateRow(key, { component_type: t, operational_treatment: defaultTreatment(t) });
  }

  async function loadForEdit(id: string) {
    setBusy(true); setError(null);
    try {
      const { combo, components: comps } = await apiJson<{ combo: DirectCombo; components: Array<{ component_type: ComponentType; name_snapshot: string; menu_component_id: string | null; menu_item_id: string | null; quantity: number; operational_treatment: OperationalTreatment; is_extra: boolean; extra_price: number }> }>(`/api/direct-ordering/combos/${id}`);
      setEditingId(id);
      setName(combo.name);
      setDescription(combo.description ?? "");
      setPrice(String(combo.fixed_price));
      setRows(comps.map((c) => ({ _key: crypto.randomUUID(), component_type: c.component_type, name_snapshot: c.name_snapshot, menu_component_id: c.menu_component_id, menu_item_id: c.menu_item_id, quantity: Number(c.quantity), operational_treatment: c.operational_treatment, is_extra: c.is_extra, extra_price: Number(c.extra_price) })));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load combo.");
    } finally { setBusy(false); }
  }

  function buildComponentsPayload() {
    return rows.map((r, i) => ({
      component_type: r.component_type,
      name_snapshot: r.name_snapshot,
      menu_component_id: r.menu_component_id,
      menu_item_id: r.menu_item_id,
      quantity: Number(r.quantity) || 1,
      operational_treatment: r.operational_treatment,
      is_extra: r.is_extra,
      extra_price: Number(r.extra_price) || 0,
      sort_order: i,
    }));
  }

  async function save() {
    setError(null); setSuccess(null);
    if (rows.length === 0) { setError("A combo must contain at least one component."); return; }
    if (rows.some((r) => (r.component_type === "main" || r.component_type === "soup") && !r.menu_item_id)) {
      setError("Main meals and soups must reference a published menu item.");
      return;
    }
    if (rows.some((r) => !r.name_snapshot.trim())) { setError("Every component needs a name."); return; }
    setBusy(true);
    try {
      if (editingId) {
        await apiJson(`/api/direct-ordering/combos/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ combo: { name, description, fixed_price: Number(price) }, components: buildComponentsPayload() }),
        });
        setSuccess("Combo updated.");
      } else {
        await apiJson("/api/direct-ordering/combos", {
          method: "POST",
          body: JSON.stringify({ combo: { name, description, fixed_price: Number(price), status: "active" }, components: buildComponentsPayload() }),
        });
        setSuccess("Combo created.");
      }
      resetBuilder();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally { setBusy(false); }
  }

  async function archive(id: string) {
    setBusy(true); setError(null);
    try {
      await apiJson(`/api/direct-ordering/combos/${id}`, { method: "PATCH", body: JSON.stringify({ archive: true }) });
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Archive failed.");
    } finally { setBusy(false); }
  }

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Standard Combos"
        description="Fixed retail combos. Any structurally valid component combination is allowed — no main meal, protein, side, soup or swallow is required. Extras stay separately purchasable and never alter the fixed combo."
      />
      <Banner error={error} success={success} />

      <Card>
        <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{editingId ? "Edit combo" : "New combo"}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <input className={inputClass} placeholder="Combo name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={inputClass} placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <input type="number" min={0} step="0.01" className={inputClass} placeholder="Fixed price (₦)" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>

        <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Components</h3>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r._key} className="grid items-center gap-2 sm:grid-cols-12">
              <select className={`${inputClass} sm:col-span-2`} value={r.component_type} onChange={(e) => setType(r._key, e.target.value as ComponentType)}>
                {COMPONENT_TYPES.map((t) => (<option key={t} value={t}>{t}</option>))}
              </select>
              {(r.component_type === "main" || r.component_type === "soup") ? (
                <div className="sm:col-span-6">
                  <MenuItemPicker
                    selectedId={r.menu_item_id}
                    onSelect={(item) => updateRow(r._key, { menu_item_id: item?.id ?? null, name_snapshot: item?.canonical_name ?? "" })}
                  />
                  {r.name_snapshot && <p className="mt-1 text-xs text-zinc-500">Selected: {r.name_snapshot}</p>}
                </div>
              ) : (
                <>
                  {(r.component_type === "side" || r.component_type === "drink" || r.component_type === "extra") ? (
                    <select
                      className={`${inputClass} sm:col-span-3`}
                      value={r.menu_component_id ?? ""}
                      onChange={(e) => {
                        const comp = components.find((c) => c.id === e.target.value);
                        updateRow(r._key, { menu_component_id: e.target.value || null, name_snapshot: comp?.name ?? r.name_snapshot });
                      }}
                    >
                      <option value="">Link component…</option>
                      {components.filter((c) => c.component_type === r.component_type).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                    </select>
                  ) : (
                    <div className="sm:col-span-3" />
                  )}
                  <input className={`${inputClass} sm:col-span-3`} placeholder="Display name" value={r.name_snapshot} onChange={(e) => updateRow(r._key, { name_snapshot: e.target.value })} />
                </>
              )}
              <input type="number" min={0.01} step="0.01" className={`${inputClass} sm:col-span-1`} value={r.quantity} onChange={(e) => updateRow(r._key, { quantity: Number(e.target.value) })} />
              <select className={`${inputClass} sm:col-span-2`} value={r.operational_treatment} onChange={(e) => updateRow(r._key, { operational_treatment: e.target.value as OperationalTreatment })}>
                {TREATMENTS.map((t) => (<option key={t} value={t}>{t}</option>))}
              </select>
              <button className={`${subtleBtn} sm:col-span-1`} onClick={() => setRows((prev) => prev.filter((x) => x._key !== r._key))}>Remove</button>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={subtleBtn} onClick={() => setRows((prev) => [...prev, blankComponent()])}>+ Add component</button>
          <button className={primaryBtn} disabled={busy} onClick={save}>{editingId ? "Save combo" : "Create combo"}</button>
          {editingId && <button className={subtleBtn} onClick={resetBuilder}>Cancel edit</button>}
        </div>

        {rows.length > 0 && (
          <div className="mt-5 rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Operational Treatment Preview (read-only — nothing is persisted)</p>
            <div className="space-y-1">
              {preview.map((p) => (
                <div key={p.componentId} className="flex items-center justify-between text-sm">
                  <span className="text-zinc-700 dark:text-zinc-300">{p.name} <span className="text-zinc-400">×{p.quantity} · {p.componentType}</span></span>
                  <Pill tone={TREATMENT_LABEL[p.treatment].tone}>{TREATMENT_LABEL[p.treatment].label}</Pill>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      <div className="mt-6">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Existing combos</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-zinc-500"><th className="pb-2 pr-3">Name</th><th className="pb-2 pr-3">Price</th><th className="pb-2 pr-3">Status</th><th className="pb-2">Actions</th></tr></thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {combos.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3 font-medium text-zinc-900 dark:text-zinc-100">{c.name}</td>
                    <td className="py-2 pr-3">₦{Number(c.fixed_price).toFixed(2)}</td>
                    <td className="py-2 pr-3"><Pill tone={c.status === "active" ? "green" : c.status === "archived" ? "red" : "zinc"}>{c.status}</Pill></td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <button className={subtleBtn} disabled={busy} onClick={() => loadForEdit(c.id)}>Edit</button>
                        {c.status !== "archived" && <button className={subtleBtn} disabled={busy} onClick={() => archive(c.id)}>Archive</button>}
                      </div>
                    </td>
                  </tr>
                ))}
                {combos.length === 0 && <tr><td colSpan={4} className="py-4 text-center text-zinc-500">No combos yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
