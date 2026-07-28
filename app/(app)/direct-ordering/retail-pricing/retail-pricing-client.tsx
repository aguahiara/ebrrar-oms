"use client";

import { useEffect, useState } from "react";
import type { MenuComponent, RetailPrice, RetailPriceList, SourceKind } from "@/lib/direct-order-types";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill, primaryBtn, subtleBtn } from "../_shared";
import { MenuItemPicker, type PickedMenuItem } from "../_menu-item-picker";

const todayISO = () => new Date().toISOString().slice(0, 10);

export default function RetailPricingClient() {
  const [lists, setLists] = useState<RetailPriceList[]>([]);
  const [components, setComponents] = useState<MenuComponent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [prices, setPrices] = useState<RetailPrice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // New-list form
  const [nlName, setNlName] = useState("");
  const [nlFrom, setNlFrom] = useState(todayISO());
  const [nlTo, setNlTo] = useState("");
  const [nlDefault, setNlDefault] = useState(false);

  // New-price form
  const [npType, setNpType] = useState<SourceKind>("menu_component");
  const [npComponent, setNpComponent] = useState("");
  const [npName, setNpName] = useState("");
  const [npMenuItem, setNpMenuItem] = useState<PickedMenuItem | null>(null);
  const [npPrice, setNpPrice] = useState("");

  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiJson<RetailPriceList[]>("/api/direct-ordering/retail-price-lists"),
      apiJson<MenuComponent[]>("/api/direct-ordering/menu-components?active=true"),
    ])
      .then(([l, c]) => {
        if (!alive) return;
        setLists(l);
        setComponents(c);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load.");
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  async function loadPrices(listId: string) {
    setSelected(listId);
    try {
      setPrices(await apiJson<RetailPrice[]>(`/api/direct-ordering/retail-prices?listId=${listId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load prices.");
    }
  }

  async function createList() {
    setError(null); setSuccess(null); setBusy(true);
    try {
      await apiJson("/api/direct-ordering/retail-price-lists", {
        method: "POST",
        body: JSON.stringify({ name: nlName, effective_from: nlFrom, effective_to: nlTo || null, is_default: nlDefault, status: "draft" }),
      });
      setNlName(""); setNlTo(""); setNlDefault(false);
      setSuccess("Price list created (Draft).");
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed.");
    } finally { setBusy(false); }
  }

  async function patchList(id: string, body: Record<string, unknown>) {
    setError(null); setBusy(true);
    try {
      await apiJson(`/api/direct-ordering/retail-price-lists/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally { setBusy(false); }
  }

  async function addPrice() {
    if (!selected) return;
    setError(null); setSuccess(null); setBusy(true);
    try {
      const body: Record<string, unknown> = {
        retail_price_list_id: selected,
        priceable_type: npType,
        unit_price: Number(npPrice),
      };
      if (npType === "menu_component") body.menu_component_id = npComponent;
      else if (npType === "menu_item") body.menu_item_id = npMenuItem?.id;
      else if (npType === "protein") body.protein_name = npName;
      else if (npType === "swallow") body.swallow_name = npName;
      await apiJson("/api/direct-ordering/retail-prices", { method: "POST", body: JSON.stringify(body) });
      setNpPrice(""); setNpName(""); setNpComponent(""); setNpMenuItem(null);
      setSuccess("Price added.");
      await loadPrices(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Add price failed.");
    } finally { setBusy(false); }
  }

  async function togglePrice(p: RetailPrice) {
    setBusy(true);
    try {
      const body = p.is_available_for_direct ? { deactivate: true } : { is_available_for_direct: true };
      await apiJson(`/api/direct-ordering/retail-prices/${p.id}`, { method: "PATCH", body: JSON.stringify(body) });
      if (selected) await loadPrices(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally { setBusy(false); }
  }

  const componentName = (id: string | null) => components.find((c) => c.id === id)?.name ?? "—";

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Retail Pricing"
        description="Retail price lists and item prices for direct customer ordering. Isolated from corporate menu/order pricing. Amounts must be greater than zero. No commercial prices are pre-set."
      />
      <Banner error={error} success={success} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Price lists</h2>
          <div className="mb-4 space-y-2 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 p-3">
            <input className={inputClass} placeholder="New price list name" value={nlName} onChange={(e) => setNlName(e.target.value)} />
            <div className="flex gap-2">
              <label className="flex-1 text-xs text-zinc-500">From<input type="date" className={inputClass} value={nlFrom} onChange={(e) => setNlFrom(e.target.value)} /></label>
              <label className="flex-1 text-xs text-zinc-500">To (optional)<input type="date" className={inputClass} value={nlTo} onChange={(e) => setNlTo(e.target.value)} /></label>
            </div>
            <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
              <input type="checkbox" checked={nlDefault} onChange={(e) => setNlDefault(e.target.checked)} /> Mark as default
            </label>
            <button className={primaryBtn} disabled={busy || !nlName.trim()} onClick={createList}>Create list</button>
          </div>
          <div className="space-y-2">
            {lists.map((l) => (
              <div key={l.id} className={`rounded-lg border p-3 ${selected === l.id ? "border-emerald-500" : "border-zinc-200 dark:border-zinc-800"}`}>
                <div className="flex items-center justify-between gap-2">
                  <button className="text-left" onClick={() => loadPrices(l.id)}>
                    <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{l.name}</span>
                    <span className="ml-2 text-xs text-zinc-500">{l.currency} · {l.effective_from}{l.effective_to ? ` → ${l.effective_to}` : ""}</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    {l.is_default && <Pill tone="blue">default</Pill>}
                    <Pill tone={l.status === "active" ? "green" : l.status === "superseded" ? "zinc" : "amber"}>{l.status}</Pill>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {l.status !== "active" ? (
                    <button className={subtleBtn} disabled={busy} onClick={() => patchList(l.id, { status: "active" })}>Activate</button>
                  ) : (
                    <button className={subtleBtn} disabled={busy} onClick={() => patchList(l.id, { status: "superseded" })}>Deactivate</button>
                  )}
                  {!l.is_default && (
                    <button className={subtleBtn} disabled={busy} onClick={() => patchList(l.id, { is_default: true, status: "active" })}>Make default</button>
                  )}
                </div>
              </div>
            ))}
            {lists.length === 0 && <p className="text-sm text-zinc-500">No price lists yet.</p>}
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Prices {selected ? `· ${lists.find((l) => l.id === selected)?.name ?? ""}` : ""}
          </h2>
          {!selected ? (
            <p className="text-sm text-zinc-500">Select a price list to view and add prices.</p>
          ) : (
            <>
              <div className="mb-4 space-y-2 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 p-3">
                <select className={inputClass} value={npType} onChange={(e) => { setNpType(e.target.value as SourceKind); setNpMenuItem(null); }}>
                  <option value="menu_component">Menu component (side/drink/extra)</option>
                  <option value="menu_item">Menu item (main meal / soup)</option>
                  <option value="protein">Protein</option>
                  <option value="swallow">Swallow</option>
                </select>
                {npType === "menu_component" ? (
                  <select className={inputClass} value={npComponent} onChange={(e) => setNpComponent(e.target.value)}>
                    <option value="">Select a component…</option>
                    {components.map((c) => (<option key={c.id} value={c.id}>{c.component_type} · {c.name}</option>))}
                  </select>
                ) : npType === "menu_item" ? (
                  <MenuItemPicker selectedId={npMenuItem?.id ?? null} onSelect={setNpMenuItem} />
                ) : (
                  <input className={inputClass} placeholder={`${npType} name`} value={npName} onChange={(e) => setNpName(e.target.value)} />
                )}
                <input type="number" min={0} step="0.01" className={inputClass} placeholder="Unit price (₦)" value={npPrice} onChange={(e) => setNpPrice(e.target.value)} />
                <button className={primaryBtn} disabled={busy || !npPrice || (npType === "menu_item" && !npMenuItem) || (npType === "menu_component" && !npComponent)} onClick={addPrice}>Add price</button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs uppercase tracking-wide text-zinc-500"><th className="pb-2 pr-3">Item</th><th className="pb-2 pr-3">Type</th><th className="pb-2 pr-3">Price</th><th className="pb-2 pr-3">Available</th><th className="pb-2">Action</th></tr></thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {prices.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-3">{p.priceable_type === "menu_component" ? componentName(p.menu_component_id) : p.priceable_type === "menu_item" ? "(menu item)" : (p.protein_name ?? p.swallow_name ?? "—")}</td>
                        <td className="py-2 pr-3 text-zinc-500">{p.priceable_type}</td>
                        <td className="py-2 pr-3">₦{Number(p.unit_price).toFixed(2)}</td>
                        <td className="py-2 pr-3"><Pill tone={p.is_available_for_direct ? "green" : "zinc"}>{p.is_available_for_direct ? "yes" : "no"}</Pill></td>
                        <td className="py-2"><button className={subtleBtn} disabled={busy} onClick={() => togglePrice(p)}>{p.is_available_for_direct ? "Deactivate" : "Reactivate"}</button></td>
                      </tr>
                    ))}
                    {prices.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-zinc-500">No prices in this list.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
