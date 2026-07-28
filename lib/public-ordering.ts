// Public direct-ordering service (server-only). Validates the managed link,
// builds a public-safe catalogue, and performs secure submission. All pricing,
// availability and customer resolution happen here — never in the browser. The
// direct tables are service-role-only; the public browser reaches this only
// through the /api/public/* routes. Corporate menu tables are read via the anon
// singleton (as elsewhere); direct tables via the service-role client.

import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { supabase as anon } from "@/lib/supabase";
import { fetchMenuItemsForVersion } from "@/lib/menu-catalog";
import { enumerateServiceDates } from "@/lib/ordering-link-dates";
import { normaliseMobile } from "@/lib/mobile-normalisation";
import { upsertDirectCustomer } from "@/lib/direct-customers";
import {
  buildPublicOrderItems,
  computePublicOrderTotals,
  type CartItem,
  type CatalogueResolvers,
  type PriceKey,
  type ResolvedItem,
} from "@/lib/public-order-pricing";
import type { ComponentType, OperationalTreatment, SourceKind } from "@/lib/direct-order-types";

// ─── Link context ─────────────────────────────────────────────────────────────

type LinkContext = {
  linkId: string;
  serviceDates: string[];
  menuVersionByDate: Record<string, string>;
  priceListId: string;
  currency: string;
  deliveryZones: Array<{ id: string; name: string; fee: number }>;
};

export type LinkValidation =
  | { ok: true; ctx: LinkContext }
  | { ok: false; reason: string; message: string };

function priceKeyId(key: PriceKey): string {
  switch (key.kind) {
    case "menu_item":
      return `mi:${key.menu_item_id}`;
    case "menu_component":
      return `mc:${key.menu_component_id}`;
    case "protein":
      return `pr:${(key.protein_name ?? "").toLowerCase()}`;
    case "swallow":
      return `sw:${(key.swallow_name ?? "").toLowerCase()}`;
  }
}

async function resolveActivePriceListId(
  svc: ReturnType<typeof createSupabaseServiceClient>,
  linkListId: string | null,
): Promise<string | null> {
  const today = new Date().toISOString().slice(0, 10);
  if (linkListId) {
    const { data } = await svc
      .from("retail_price_lists")
      .select("id, status, effective_to")
      .eq("id", linkListId)
      .maybeSingle();
    if (data?.status === "active" && (!data.effective_to || (data.effective_to as string) >= today)) {
      return data.id as string;
    }
    return null;
  }
  const { data } = await svc
    .from("retail_price_lists")
    .select("id, effective_to")
    .eq("is_default", true)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  if (data && (!data.effective_to || (data.effective_to as string) >= today)) return data.id as string;
  return null;
}

/** Validate a public link by token and assemble its ordering context. */
export async function loadLinkContext(token: string): Promise<LinkValidation> {
  const fail = (reason: string, message: string): LinkValidation => ({ ok: false, reason, message });
  if (!token || token.length < 8) return fail("bad_token", "This ordering link is not valid.");

  const svc = createSupabaseServiceClient();
  const { data: link } = await svc.from("direct_order_links").select("*").eq("token", token).maybeSingle();
  if (!link) return fail("not_found", "This ordering link is not valid.");
  if (link.status !== "active") return fail("inactive", "This ordering link is not currently active.");

  const now = new Date();
  if (link.expires_at && new Date(link.expires_at as string) <= now) {
    return fail("expired", "This ordering link has expired.");
  }
  if (link.ordering_cutoff && new Date(link.ordering_cutoff as string) <= now) {
    return fail("cutoff", "Ordering has closed for this link.");
  }
  if (!link.service_date_from) return fail("no_dates", "This ordering link is not fully configured.");

  const en = enumerateServiceDates(
    link.service_date_from as string,
    (link.service_date_to as string | null) ?? (link.service_date_from as string),
  );
  if (en.dates.length === 0) return fail("no_dates", "No service dates are available for this link.");

  // Exact published global menu per week — no unrelated-week fallback.
  const { data: versions } = await anon
    .from("menu_version")
    .select("id, service_week_start")
    .is("customer_id", null)
    .eq("status", "Published")
    .in("service_week_start", en.weeks);
  const versionByWeek = new Map((versions ?? []).map((v) => [v.service_week_start as string, v.id as string]));

  const menuVersionByDate: Record<string, string> = {};
  const serviceDates: string[] = [];
  for (const d of en.dates) {
    const vid = versionByWeek.get(d.serviceWeekStart);
    if (vid) {
      menuVersionByDate[d.date] = vid;
      serviceDates.push(d.date);
    }
  }
  if (serviceDates.length === 0) return fail("no_menu", "No menu is available for the selected dates.");

  const priceListId = await resolveActivePriceListId(svc, (link.retail_price_list_id as string | null) ?? null);
  if (!priceListId) return fail("no_pricing", "This ordering link is not ready. Please contact us.");

  const { data: zoneRows } = await svc
    .from("direct_order_link_zones")
    .select("delivery_zones ( id, name, default_delivery_charge, status )")
    .eq("direct_order_link_id", link.id);
  const deliveryZones = (zoneRows ?? [])
    .map((z) => (Array.isArray(z.delivery_zones) ? z.delivery_zones[0] : z.delivery_zones))
    .filter((z): z is { id: string; name: string; default_delivery_charge: number; status: string } => !!z && z.status === "active")
    .map((z) => ({ id: z.id, name: z.name, fee: Number(z.default_delivery_charge) }));

  return {
    ok: true,
    ctx: { linkId: link.id as string, serviceDates, menuVersionByDate, priceListId, currency: "NGN", deliveryZones },
  };
}

// ─── Catalogue resolvers (shared by catalogue + submission) ──────────────────

type Resolvers = CatalogueResolvers & {
  activeCombos: Array<{ id: string; name: string; fixed_price: number }>;
  pricedMenuItems: Array<{ id: string; name: string; price: number }>;
  pricedComponents: Array<{ id: string; name: string; component_type: ComponentType; price: number }>;
  pricedProteins: Array<{ name: string; price: number }>;
  pricedSwallows: Array<{ name: string; price: number }>;
};

async function buildResolvers(priceListId: string, menuVersionId: string): Promise<Resolvers> {
  const svc = createSupabaseServiceClient();

  const [pricesRes, componentsRes, combosRes, comboCompsRes, menuItems] = await Promise.all([
    svc
      .from("retail_prices")
      .select("id, priceable_type, menu_item_id, menu_component_id, protein_name, swallow_name, unit_price")
      .eq("retail_price_list_id", priceListId)
      .eq("is_available_for_direct", true),
    svc.from("menu_components").select("id, name, component_type, status").eq("status", "active"),
    svc.from("direct_combos").select("id, name, fixed_price, status").eq("status", "active"),
    svc
      .from("direct_combo_components")
      .select("direct_combo_id, component_type, source_kind:component_type, menu_item_id, menu_component_id, protein_name, swallow_name, name_snapshot, quantity, cut:default_cut, size:default_size, subtype:default_subtype, operational_treatment"),
    fetchMenuItemsForVersion(menuVersionId),
  ]);

  const priceMap = new Map<string, { unit_price: number; retail_price_id: string }>();
  const nameMap = new Map<string, string>();
  for (const p of pricesRes.data ?? []) {
    const key: PriceKey = {
      kind: p.priceable_type as SourceKind,
      menu_item_id: p.menu_item_id as string | null,
      menu_component_id: p.menu_component_id as string | null,
      protein_name: p.protein_name as string | null,
      swallow_name: p.swallow_name as string | null,
    };
    priceMap.set(priceKeyId(key), { unit_price: Number(p.unit_price), retail_price_id: p.id as string });
  }

  const componentById = new Map(
    (componentsRes.data ?? []).map((c) => [c.id as string, { name: c.name as string, component_type: c.component_type as ComponentType }]),
  );
  const menuItemById = new Map(menuItems.map((m) => [m.id, m.canonical_name]));
  for (const [id, name] of menuItemById) nameMap.set(`mi:${id}`, name);
  for (const [id, c] of componentById) nameMap.set(`mc:${id}`, c.name);

  const comboComponents = new Map<string, ResolvedCatalogueComboComponent[]>();
  for (const cc of comboCompsRes.data ?? []) {
    const list = comboComponents.get(cc.direct_combo_id as string) ?? [];
    list.push({
      component_type: cc.component_type as ComponentType,
      source_kind: comboSourceKind(cc.component_type as ComponentType),
      menu_item_id: (cc.menu_item_id as string | null) ?? null,
      menu_component_id: (cc.menu_component_id as string | null) ?? null,
      name_snapshot: cc.name_snapshot as string,
      quantity: Number(cc.quantity),
      cut: (cc.cut as string | null) ?? null,
      size: (cc.size as string | null) ?? null,
      subtype: (cc.subtype as string | null) ?? null,
      operational_treatment: cc.operational_treatment as OperationalTreatment,
    });
    comboComponents.set(cc.direct_combo_id as string, list);
  }
  const comboById = new Map(
    (combosRes.data ?? []).map((c) => [c.id as string, { name: c.name as string, fixed_price: Number(c.fixed_price) }]),
  );

  const resolvers: Resolvers = {
    resolvePrice: (key) => priceMap.get(priceKeyId(key)) ?? null,
    resolveCombo: (comboId) => {
      const combo = comboById.get(comboId);
      if (!combo) return null;
      return { name: combo.name, fixed_price: combo.fixed_price, active: true, components: comboComponents.get(comboId) ?? [] };
    },
    isComponentActive: (id) => componentById.has(id),
    isMenuItemAvailable: (id) => menuItemById.has(id),
    nameFor: (key) => {
      if (key.kind === "protein") return key.protein_name ?? "Protein";
      if (key.kind === "swallow") return key.swallow_name ?? "Swallow";
      return nameMap.get(priceKeyId(key)) ?? "Item";
    },
    activeCombos: (combosRes.data ?? []).map((c) => ({ id: c.id as string, name: c.name as string, fixed_price: Number(c.fixed_price) })),
    pricedMenuItems: menuItems
      .filter((m) => priceMap.has(`mi:${m.id}`))
      .map((m) => ({ id: m.id, name: m.canonical_name, price: priceMap.get(`mi:${m.id}`)!.unit_price })),
    pricedComponents: (componentsRes.data ?? [])
      .filter((c) => priceMap.has(`mc:${c.id}`))
      .map((c) => ({ id: c.id as string, name: c.name as string, component_type: c.component_type as ComponentType, price: priceMap.get(`mc:${c.id}`)!.unit_price })),
    pricedProteins: (pricesRes.data ?? [])
      .filter((p) => p.priceable_type === "protein")
      .map((p) => ({ name: p.protein_name as string, price: Number(p.unit_price) })),
    pricedSwallows: (pricesRes.data ?? [])
      .filter((p) => p.priceable_type === "swallow")
      .map((p) => ({ name: p.swallow_name as string, price: Number(p.unit_price) })),
  };
  return resolvers;
}

type ResolvedCatalogueComboComponent = {
  component_type: ComponentType;
  source_kind: SourceKind;
  menu_item_id: string | null;
  menu_component_id: string | null;
  name_snapshot: string;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  operational_treatment: OperationalTreatment;
};

function comboSourceKind(t: ComponentType): SourceKind {
  if (t === "main" || t === "soup") return "menu_item";
  if (t === "protein") return "protein";
  if (t === "swallow") return "swallow";
  return "menu_component";
}

// ─── Public catalogue (public-safe projection) ───────────────────────────────

export type PublicCatalogue = {
  serviceDay: string;
  serviceDates: string[];
  currency: string;
  mains: Array<{ menu_item_id: string; name: string; price: number }>;
  proteins: Array<{ name: string; price: number }>;
  swallows: Array<{ name: string; price: number }>;
  sides: Array<{ menu_component_id: string; name: string; price: number }>;
  drinks: Array<{ menu_component_id: string; name: string; price: number }>;
  extras: Array<{ menu_component_id: string; name: string; price: number }>;
  combos: Array<{ combo_id: string; name: string; fixed_price: number; components: Array<{ name: string; quantity: number; component_type: ComponentType }> }>;
  fulfilment: { pickup: boolean; deliveryZones: Array<{ id: string; name: string; fee: number }> };
};

export type CatalogueResult =
  | { ok: true; catalogue: PublicCatalogue }
  | { ok: false; reason: string; message: string };

export async function fetchPublicCatalogue(token: string, serviceDay: string): Promise<CatalogueResult> {
  const link = await loadLinkContext(token);
  if (!link.ok) return link;
  const { ctx } = link;
  const versionId = ctx.menuVersionByDate[serviceDay];
  if (!versionId) return { ok: false, reason: "date", message: "Ordering is not available for the selected date." };

  const r = await buildResolvers(ctx.priceListId, versionId);

  const comboView = r.activeCombos
    .filter((c) => c.fixed_price > 0)
    .map((c) => {
      const combo = r.resolveCombo(c.id);
      return {
        combo_id: c.id,
        name: c.name,
        fixed_price: c.fixed_price,
        components: (combo?.components ?? []).map((cc) => ({ name: cc.name_snapshot, quantity: cc.quantity, component_type: cc.component_type })),
      };
    });

  const byType = (t: ComponentType) =>
    r.pricedComponents.filter((c) => c.component_type === t).map((c) => ({ menu_component_id: c.id, name: c.name, price: c.price }));

  return {
    ok: true,
    catalogue: {
      serviceDay,
      serviceDates: ctx.serviceDates,
      currency: ctx.currency,
      mains: r.pricedMenuItems.map((m) => ({ menu_item_id: m.id, name: m.name, price: m.price })),
      proteins: r.pricedProteins,
      swallows: r.pricedSwallows,
      sides: byType("side"),
      drinks: byType("drink"),
      extras: byType("extra"),
      combos: comboView,
      fulfilment: { pickup: true, deliveryZones: ctx.deliveryZones },
    },
  };
}

// ─── Submission ───────────────────────────────────────────────────────────────

export type PublicOrderRequest = {
  token: string;
  service_day: string;
  fulfilment_method: "pickup" | "delivery";
  delivery?: { delivery_zone_id?: string | null; address?: string | null; landmark?: string | null; instructions?: string | null } | null;
  customer: { full_name: string; mobile: string; email?: string | null; notes?: string | null };
  items: CartItem[];
  idempotency_key: string;
};

export type SubmitMeta = { ip?: string | null; userAgent?: string | null };

export type SubmitResult =
  | { ok: true; order_reference: string; idempotent: boolean; grand_total: number; payment_status: string }
  | { ok: false; reason: string; message: string; reviewErrors?: string[] };

export async function submitPublicOrder(req: PublicOrderRequest, meta: SubmitMeta = {}): Promise<SubmitResult> {
  const link = await loadLinkContext(req.token);
  if (!link.ok) return { ok: false, reason: link.reason, message: link.message };
  const { ctx } = link;

  const versionId = ctx.menuVersionByDate[req.service_day];
  if (!versionId) return { ok: false, reason: "date", message: "Ordering is not available for the selected date." };

  // Fulfilment + delivery.
  let deliveryFee = 0;
  let deliveryPayload: Record<string, unknown> | null = null;
  if (req.fulfilment_method === "delivery") {
    const zone = ctx.deliveryZones.find((z) => z.id === req.delivery?.delivery_zone_id);
    if (!zone) return { ok: false, reason: "zone", message: "Please choose a valid delivery area." };
    if (!req.delivery?.address?.trim()) return { ok: false, reason: "address", message: "A delivery address is required." };
    deliveryFee = zone.fee;
    deliveryPayload = {
      fulfilment_method: "delivery",
      delivery_zone_id: zone.id,
      address: req.delivery.address.trim(),
      landmark: req.delivery.landmark ?? null,
      delivery_instructions: req.delivery.instructions ?? null,
      delivery_charge_snapshot: deliveryFee,
    };
  }

  // Server-side pricing (client prices are never trusted — cart carries no prices).
  const resolvers = await buildResolvers(ctx.priceListId, versionId);
  const built = buildPublicOrderItems(req.items, resolvers);
  if (!built.ok) {
    return {
      ok: false,
      reason: "catalogue",
      message: "Some items changed or are no longer available. Please review your order.",
      reviewErrors: built.errors,
    };
  }
  const totals = computePublicOrderTotals({ subtotal: built.subtotal, deliveryFee });

  // Customer: normalise mobile, match/create (no uncontrolled duplicates).
  const norm = normaliseMobile(req.customer.mobile);
  if (!norm.ok) return { ok: false, reason: "mobile", message: "Please enter a valid mobile number." };
  if (!req.customer.full_name?.trim()) return { ok: false, reason: "name", message: "Please enter your name." };
  const customer = await upsertDirectCustomer({
    full_name: req.customer.full_name,
    mobile_raw: norm.raw,
    email: req.customer.email ?? null,
    source: "public",
  });

  const pricingSnapshot = {
    priced_at: new Date().toISOString(),
    service_day: req.service_day,
    menu_version_id: versionId,
    currency: ctx.currency,
    items: built.items,
    totals,
  };

  const svc = createSupabaseServiceClient();
  const { data, error } = await svc.rpc("create_public_direct_order", {
    p_order: {
      direct_customer_id: customer.id,
      direct_order_link_id: ctx.linkId,
      service_day: req.service_day,
      menu_version_id: versionId,
      retail_price_list_id: ctx.priceListId,
      fulfilment_method: req.fulfilment_method,
      currency: ctx.currency,
      subtotal: totals.subtotal,
      discount_total: totals.discountTotal,
      delivery_charge: totals.deliveryCharge,
      tax_rate_snapshot: totals.taxRateSnapshot,
      tax_total: totals.taxTotal,
      grand_total: totals.grandTotal,
      pricing_snapshot: pricingSnapshot,
      idempotency_key: req.idempotency_key,
      request_ip: meta.ip ?? null,
      request_user_agent: meta.userAgent ?? null,
      customer_notes: req.customer.notes ?? null,
    },
    p_items: built.items.map((i: ResolvedItem, idx) => ({ ...i, sort_order: idx })),
    p_delivery: deliveryPayload,
  });
  if (error) throw new Error(error.message);

  const result = data as { order_reference: string; idempotent: boolean };
  return {
    ok: true,
    order_reference: result.order_reference,
    idempotent: result.idempotent,
    grand_total: totals.grandTotal,
    payment_status: "payment_pending",
  };
}
