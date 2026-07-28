"use client";

import { useEffect, useMemo, useState } from "react";

// ─── Types mirroring the public catalogue projection ─────────────────────────
type PricedItem = { menu_component_id?: string; menu_item_id?: string; name: string; price: number };
type Protein = { name: string; price: number };
type Combo = { combo_id: string; name: string; fixed_price: number; components: Array<{ name: string; quantity: number; component_type: string }> };
type Zone = { id: string; name: string; fee: number };
type Catalogue = {
  serviceDay: string;
  serviceDates: string[];
  currency: string;
  mains: PricedItem[];
  proteins: Protein[];
  swallows: Protein[];
  sides: PricedItem[];
  drinks: PricedItem[];
  extras: PricedItem[];
  combos: Combo[];
  fulfilment: { pickup: boolean; deliveryZones: Zone[] };
};

type CartComponent = {
  component_type: string;
  source_kind: "menu_item" | "menu_component" | "protein" | "swallow";
  menu_item_id?: string;
  menu_component_id?: string;
  protein_name?: string;
  swallow_name?: string;
  quantity: number;
};
type CartEntry = {
  _key: string;
  item_type: "combo" | "custom_meal" | "standalone_item";
  combo_id?: string;
  quantity: number;
  components?: CartComponent[];
  label: string;
  estUnit: number;
};

const naira = (n: number) => `₦${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const input = "w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm";
const btn = "rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50";
const subtle = "rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800";

export default function PublicOrderClient({ token }: { token: string }) {
  const [dates, setDates] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartEntry[]>([]);

  const [method, setMethod] = useState<"pickup" | "delivery">("pickup");
  const [zoneId, setZoneId] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [instructions, setInstructions] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");

  const [idemKey] = useState<string>(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reviewErrors, setReviewErrors] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{ order_reference: string; grand_total: number; payment_status: string } | null>(null);

  // Load valid service dates once.
  useEffect(() => {
    let alive = true;
    fetch(`/api/public/menu/${token}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "This link is not available.");
        return d as { serviceDates: string[] };
      })
      .then((d) => { if (alive) { setDates(d.serviceDates); setLoadError(null); } })
      .catch((e) => { if (alive) setLoadError(e instanceof Error ? e.message : "This link is not available."); });
    return () => { alive = false; };
  }, [token]);

  // Load catalogue when a date is chosen (cleared in the date onChange).
  useEffect(() => {
    if (!date) return;
    let alive = true;
    fetch(`/api/public/menu/${token}?date=${date}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? "Menu unavailable.");
        return d as Catalogue;
      })
      .then((c) => { if (alive) { setCat(c); setLoadError(null); } })
      .catch((e) => { if (alive) { setCat(null); setLoadError(e instanceof Error ? e.message : "Menu unavailable."); } });
    return () => { alive = false; };
  }, [date, token]);

  const subtotal = useMemo(() => cart.reduce((s, e) => s + e.estUnit * e.quantity, 0), [cart]);
  const deliveryFee = useMemo(
    () => (method === "delivery" ? cat?.fulfilment.deliveryZones.find((z) => z.id === zoneId)?.fee ?? 0 : 0),
    [method, zoneId, cat],
  );
  const estTotal = subtotal + deliveryFee;

  function addEntry(entry: Omit<CartEntry, "_key">) {
    setCart((prev) => [...prev, { ...entry, _key: crypto.randomUUID() }]);
  }
  function addStandalone(c: CartComponent, label: string, price: number) {
    addEntry({ item_type: "standalone_item", quantity: 1, components: [{ ...c, quantity: 1 }], label, estUnit: price });
  }
  function addComboToCart(combo: Combo) {
    addEntry({ item_type: "combo", combo_id: combo.combo_id, quantity: 1, label: combo.name, estUnit: combo.fixed_price });
  }

  async function submit() {
    setSubmitError(null); setReviewErrors([]);
    if (cart.length === 0) { setSubmitError("Your order is empty."); return; }
    setSubmitting(true);
    try {
      const res = await fetch("/api/public/direct-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          service_day: date,
          fulfilment_method: method,
          delivery: method === "delivery" ? { delivery_zone_id: zoneId, address, landmark, instructions } : null,
          customer: { full_name: name, mobile, email: email || null, notes: notes || null },
          items: cart.map((e) => ({ item_type: e.item_type, combo_id: e.combo_id, quantity: e.quantity, components: e.components })),
          idempotency_key: idemKey,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setSubmitError(d.error ?? "Could not place your order.");
        setReviewErrors(d.reviewErrors ?? []);
        return;
      }
      setConfirmation({ order_reference: d.order_reference, grand_total: d.grand_total, payment_status: d.payment_status });
    } catch {
      setSubmitError("Could not place your order. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Confirmation view ──
  if (confirmation) {
    return (
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-zinc-900 p-6">
        <h1 className="text-xl font-bold text-emerald-700 dark:text-emerald-400">Order received</h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">Thank you, {name || "customer"}. Your order has been submitted and is subject to confirmation.</p>
        <dl className="mt-4 space-y-1 text-sm">
          <div className="flex justify-between"><dt className="text-zinc-500">Order reference</dt><dd className="font-mono font-semibold">{confirmation.order_reference}</dd></div>
          <div className="flex justify-between"><dt className="text-zinc-500">Service date</dt><dd>{date}</dd></div>
          <div className="flex justify-between"><dt className="text-zinc-500">Fulfilment</dt><dd className="capitalize">{method}</dd></div>
          {method === "delivery" && <div className="flex justify-between"><dt className="text-zinc-500">Delivery</dt><dd>{cat?.fulfilment.deliveryZones.find((z) => z.id === zoneId)?.name} ({naira(deliveryFee)})</dd></div>}
          <div className="flex justify-between"><dt className="text-zinc-500">Total</dt><dd className="font-semibold">{naira(confirmation.grand_total)}</dd></div>
          <div className="flex justify-between"><dt className="text-zinc-500">Payment</dt><dd>Payment pending</dd></div>
        </dl>
        <p className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          Payment is not collected online. Our team will contact you on {mobile} to confirm your order and arrange payment.
        </p>
      </div>
    );
  }

  if (loadError) {
    return <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center text-sm text-zinc-600 dark:text-zinc-300">{loadError}</div>;
  }

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">Place your order</h1>
        <p className="text-sm text-zinc-500">Choose a service date, add any items you like — no combination is required.</p>
      </header>

      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
        <label className="text-xs text-zinc-500">Service date</label>
        <select className={input} value={date} onChange={(e) => { const v = e.target.value; setDate(v); setCart([]); if (!v) setCat(null); }}>
          <option value="">Select a date…</option>
          {dates.map((d) => (<option key={d} value={d}>{d}</option>))}
        </select>
      </section>

      {cat && (
        <>
          {cat.combos.length > 0 && (
            <Section title="Standard combos">
              {cat.combos.map((c) => (
                <div key={c.combo_id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="text-sm font-medium">{c.name} · {naira(c.fixed_price)}</p>
                    <p className="text-xs text-zinc-500">{c.components.map((x) => `${x.name}${x.quantity > 1 ? ` ×${x.quantity}` : ""}`).join(", ")}</p>
                  </div>
                  <button className={btn} onClick={() => addComboToCart(c)}>Add</button>
                </div>
              ))}
            </Section>
          )}

          <ItemList title="Main meals & soups" items={cat.mains} onAdd={(it) => addStandalone({ component_type: "main", source_kind: "menu_item", menu_item_id: it.menu_item_id, quantity: 1 }, it.name, it.price)} />
          <ProteinList title="Proteins" items={cat.proteins} onAdd={(p) => addStandalone({ component_type: "protein", source_kind: "protein", protein_name: p.name, quantity: 1 }, p.name, p.price)} />
          <ProteinList title="Swallows" items={cat.swallows} onAdd={(p) => addStandalone({ component_type: "swallow", source_kind: "swallow", swallow_name: p.name, quantity: 1 }, p.name, p.price)} />
          <ItemList title="Sides" items={cat.sides} onAdd={(it) => addStandalone({ component_type: "side", source_kind: "menu_component", menu_component_id: it.menu_component_id, quantity: 1 }, it.name, it.price)} />
          <ItemList title="Drinks" items={cat.drinks} onAdd={(it) => addStandalone({ component_type: "drink", source_kind: "menu_component", menu_component_id: it.menu_component_id, quantity: 1 }, it.name, it.price)} />
          <ItemList title="Extras" items={cat.extras} onAdd={(it) => addStandalone({ component_type: "extra", source_kind: "menu_component", menu_component_id: it.menu_component_id, quantity: 1 }, it.name, it.price)} />

          {/* Cart */}
          <Section title={`Your order (${cart.length})`}>
            {cart.length === 0 ? (
              <p className="text-sm text-zinc-500">No items yet.</p>
            ) : (
              cart.map((e) => (
                <div key={e._key} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="text-sm">{e.label}</span>
                  <div className="flex items-center gap-2">
                    <input type="number" min={1} max={50} className="w-16 rounded border border-zinc-300 dark:border-zinc-700 bg-transparent px-2 py-1 text-sm" value={e.quantity} onChange={(ev) => setCart((prev) => prev.map((x) => (x._key === e._key ? { ...x, quantity: Math.max(1, Number(ev.target.value) || 1) } : x)))} />
                    <button className={subtle} onClick={() => setCart((prev) => prev.filter((x) => x._key !== e._key))}>Remove</button>
                  </div>
                </div>
              ))
            )}
            <div className="mt-2 border-t border-zinc-100 dark:border-zinc-800 pt-2 text-sm">
              <div className="flex justify-between text-zinc-500"><span>Estimated subtotal</span><span>{naira(subtotal)}</span></div>
              {method === "delivery" && <div className="flex justify-between text-zinc-500"><span>Delivery</span><span>{naira(deliveryFee)}</span></div>}
              <div className="flex justify-between font-semibold"><span>Estimated total</span><span>{naira(estTotal)}</span></div>
              <p className="mt-1 text-xs text-zinc-400">Final prices are confirmed by our system when you place the order.</p>
            </div>
          </Section>

          {/* Fulfilment + customer */}
          <Section title="Fulfilment">
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" checked={method === "pickup"} onChange={() => setMethod("pickup")} /> Pickup</label>
              <label className="flex items-center gap-2"><input type="radio" checked={method === "delivery"} onChange={() => setMethod("delivery")} /> Delivery</label>
            </div>
            {method === "delivery" && (
              <div className="mt-3 space-y-2">
                <select className={input} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  <option value="">Select delivery area…</option>
                  {cat.fulfilment.deliveryZones.map((z) => (<option key={z.id} value={z.id}>{z.name} — {naira(z.fee)}</option>))}
                </select>
                <input className={input} placeholder="Delivery address" value={address} onChange={(e) => setAddress(e.target.value)} />
                <input className={input} placeholder="Landmark (optional)" value={landmark} onChange={(e) => setLandmark(e.target.value)} />
                <input className={input} placeholder="Delivery instructions (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              </div>
            )}
          </Section>

          <Section title="Your details">
            <div className="space-y-2">
              <input className={input} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className={input} placeholder="Mobile number" value={mobile} onChange={(e) => setMobile(e.target.value)} />
              <input className={input} placeholder="Email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
              <input className={input} placeholder="Order notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </Section>

          {submitError && (
            <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-400">
              {submitError}
              {reviewErrors.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{reviewErrors.map((x, i) => (<li key={i}>{x}</li>))}</ul>}
            </div>
          )}
          <button className={`${btn} w-full py-3`} disabled={submitting || cart.length === 0} onClick={submit}>
            {submitting ? "Placing order…" : "Place order"}
          </button>
        </>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
      <h2 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}

function ItemList({ title, items, onAdd }: { title: string; items: PricedItem[]; onAdd: (it: PricedItem) => void }) {
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      {items.map((it) => (
        <div key={it.menu_item_id ?? it.menu_component_id ?? it.name} className="flex items-center justify-between py-1.5">
          <span className="text-sm">{it.name} · {naira(it.price)}</span>
          <button className={subtle} onClick={() => onAdd(it)}>Add</button>
        </div>
      ))}
    </Section>
  );
}

function ProteinList({ title, items, onAdd }: { title: string; items: Protein[]; onAdd: (p: Protein) => void }) {
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      {items.map((p) => (
        <div key={p.name} className="flex items-center justify-between py-1.5">
          <span className="text-sm">{p.name} · {naira(p.price)}</span>
          <button className={subtle} onClick={() => onAdd(p)}>Add</button>
        </div>
      ))}
    </Section>
  );
}
