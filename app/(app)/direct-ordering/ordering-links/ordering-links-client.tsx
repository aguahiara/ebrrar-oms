"use client";

import { useEffect, useState } from "react";
import type { DeliveryZone, DirectOrderLink, RetailPriceList } from "@/lib/direct-order-types";
import type { ReadinessSummary } from "@/lib/ordering-link-readiness";
import { apiJson, Banner, Card, inputClass, PageHeader, Pill, primaryBtn, subtleBtn } from "../_shared";

export default function OrderingLinksClient() {
  const [links, setLinks] = useState<DirectOrderLink[]>([]);
  const [lists, setLists] = useState<RetailPriceList[]>([]);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [readiness, setReadiness] = useState<Record<string, ReadinessSummary>>({});

  // Create / edit form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [priceListId, setPriceListId] = useState("");
  const [cutoff, setCutoff] = useState("");
  const [expires, setExpires] = useState("");
  const [zoneIds, setZoneIds] = useState<string[]>([]);

  const [refreshKey, setRefreshKey] = useState(0);
  const reload = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiJson<DirectOrderLink[]>("/api/direct-ordering/ordering-links"),
      apiJson<RetailPriceList[]>("/api/direct-ordering/retail-price-lists"),
      apiJson<DeliveryZone[]>("/api/direct-ordering/delivery-zones?active=true"),
    ])
      .then(([lk, pl, dz]) => {
        if (!alive) return;
        setLinks(lk);
        setLists(pl);
        setZones(dz);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load links.");
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  function resetForm() {
    setEditingId(null); setName(""); setFrom(""); setTo(""); setPriceListId(""); setCutoff(""); setExpires(""); setZoneIds([]);
  }

  async function loadForEdit(id: string) {
    setError(null); setBusy(true);
    try {
      const { link, zone_ids } = await apiJson<{ link: DirectOrderLink & { ordering_cutoff: string | null }; zone_ids: string[] }>(`/api/direct-ordering/ordering-links/${id}`);
      setEditingId(id);
      setName(link.name);
      setFrom(link.service_date_from ?? "");
      setTo(link.service_date_to ?? "");
      setPriceListId(link.retail_price_list_id ?? "");
      setCutoff(link.ordering_cutoff ? link.ordering_cutoff.slice(0, 16) : "");
      setExpires(link.expires_at ? link.expires_at.slice(0, 16) : "");
      setZoneIds(zone_ids);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load link.");
    } finally { setBusy(false); }
  }

  async function save() {
    setError(null); setSuccess(null); setBusy(true);
    // Presence-based update: empty optional fields are sent as null to CLEAR them.
    const payload = {
      name,
      service_date_from: from || null,
      service_date_to: to || null,
      retail_price_list_id: priceListId || null,
      ordering_cutoff: cutoff || null,
      expires_at: expires || null,
      delivery_zone_ids: zoneIds,
    };
    try {
      if (editingId) {
        await apiJson(`/api/direct-ordering/ordering-links/${editingId}`, { method: "PATCH", body: JSON.stringify(payload) });
        setSuccess("Link updated.");
        await checkReadiness(editingId); // re-run readiness after a successful update
      } else {
        await apiJson("/api/direct-ordering/ordering-links", { method: "POST", body: JSON.stringify(payload) });
        setSuccess("Link created (inactive by default).");
      }
      resetForm();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally { setBusy(false); }
  }

  async function checkReadiness(id: string) {
    setBusy(true); setError(null);
    try {
      const r = await apiJson<ReadinessSummary>(`/api/direct-ordering/ordering-links/${id}/readiness`);
      setReadiness((prev) => ({ ...prev, [id]: r }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Readiness check failed.");
    } finally { setBusy(false); }
  }

  async function toggle(link: DirectOrderLink) {
    setBusy(true); setError(null); setSuccess(null);
    try {
      if (link.status === "active") {
        await apiJson(`/api/direct-ordering/ordering-links/${link.id}/activate`, { method: "POST", body: JSON.stringify({ active: false }) });
        setSuccess("Link deactivated.");
      } else {
        await apiJson(`/api/direct-ordering/ordering-links/${link.id}/activate`, { method: "POST", body: JSON.stringify({}) });
        setSuccess("Link activated.");
      }
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally { setBusy(false); }
  }

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Ordering Links"
        description="Managed public ordering links. New links start inactive and can only be activated once configuration readiness passes. The public token is a non-sequential secret; the public page is not built yet."
      />
      <Banner error={error} success={success} />

      <Card>
        <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{editingId ? "Edit ordering link" : "New ordering link"}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-zinc-500">Name<input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Week of 27 Jul — Lekki" /></label>
          <label className="text-xs text-zinc-500">Retail price list<select className={inputClass} value={priceListId} onChange={(e) => setPriceListId(e.target.value)}><option value="">Use active default</option>{lists.map((l) => (<option key={l.id} value={l.id}>{l.name} ({l.status})</option>))}</select></label>
          <label className="text-xs text-zinc-500">Service date from<input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-xs text-zinc-500">Service date to<input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="text-xs text-zinc-500">Ordering cutoff<input type="datetime-local" className={inputClass} value={cutoff} onChange={(e) => setCutoff(e.target.value)} /></label>
          <label className="text-xs text-zinc-500">Expiry<input type="datetime-local" className={inputClass} value={expires} onChange={(e) => setExpires(e.target.value)} /></label>
          <label className="text-xs text-zinc-500 sm:col-span-2">Delivery zones (optional — none = pickup only)
            <select multiple className={`${inputClass} h-24`} value={zoneIds} onChange={(e) => setZoneIds(Array.from(e.target.selectedOptions, (o) => o.value))}>
              {zones.map((z) => (<option key={z.id} value={z.id}>{z.name} (₦{Number(z.default_delivery_charge).toFixed(2)})</option>))}
            </select>
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button className={primaryBtn} disabled={busy || !name.trim()} onClick={save}>{editingId ? "Save link" : "Create link (inactive)"}</button>
          {editingId && <button className={subtleBtn} disabled={busy} onClick={resetForm}>Cancel edit</button>}
        </div>
      </Card>

      <div className="mt-6">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Links</h2>
          <div className="space-y-3">
            {links.map((l) => {
              const r = readiness[l.id];
              return (
                <div key={l.id} className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{l.name}</span>
                      <span className="ml-2 text-xs text-zinc-500">{l.service_date_from ?? "—"}{l.service_date_to ? ` → ${l.service_date_to}` : ""}</span>
                      <div className="mt-1 text-xs text-zinc-400">token: <code className="rounded bg-zinc-100 dark:bg-zinc-800 px-1">{l.token.slice(0, 12)}…</code> · slug: {l.slug}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Pill tone={l.status === "active" ? "green" : l.status === "expired" ? "red" : "amber"}>{l.status}</Pill>
                      <button className={subtleBtn} disabled={busy} onClick={() => loadForEdit(l.id)}>Edit</button>
                      <button className={subtleBtn} disabled={busy} onClick={() => checkReadiness(l.id)}>Readiness</button>
                      <button className={subtleBtn} disabled={busy} onClick={() => toggle(l)}>{l.status === "active" ? "Deactivate" : "Activate"}</button>
                    </div>
                  </div>
                  {r && (
                    <div className="mt-3 rounded-lg bg-zinc-50 dark:bg-zinc-800/40 p-3">
                      <div className="mb-2 flex items-center gap-2 text-xs">
                        <Pill tone={r.canActivate ? "green" : "red"}>{r.canActivate ? "Can activate" : "Cannot activate"}</Pill>
                        <Pill tone={r.productionReady ? "green" : "amber"}>{r.productionReady ? "Production-ready" : "Not production-ready"}</Pill>
                      </div>
                      <ul className="space-y-1 text-sm">
                        {r.checks.map((c) => (
                          <li key={c.key} className="flex items-start gap-2">
                            <span>{c.status === "pass" ? "✅" : c.status === "warn" ? "⚠️" : "❌"}</span>
                            <span className="text-zinc-700 dark:text-zinc-300">{c.label}{c.detail ? ` — ${c.detail}` : ""}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
            {links.length === 0 && <p className="text-sm text-zinc-500">No ordering links yet.</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}
