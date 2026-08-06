// Pure builder + grouping for the Direct Customer packaging manifest (Activity
// 8B, Parts D–F). No database import — unit-testable in isolation.
//
// Quantity model (see lib/combos.ts planExplosion):
//   • The immutable direct-order SNAPSHOT (items × components) is authoritative
//     for CUSTOMER-FACING detail and per-order quantities. An item carries a
//     quantity multiplier; each component a per-unit quantity. The ordered total
//     for a component = item.quantity × component.quantity. This is how a combo
//     ordered ×3 shows quantity 3, and 2 proteins per combo × 3 combos shows 6.
//   • The RELEASED operational rows (order_line + order_protein_lines) are the
//     PRODUCTION source of truth for meals/proteins. A protein line stores the
//     per-meal count, so its packed total = order_line.quantity × protein.quantity.
//   • Drinks / extras and standalone sides/swallows may create NO kitchen line;
//     they are preserved from the snapshot so they are never lost.
//   • Snapshot totals and operational totals are DISJOINT views and are never
//     summed together — no double counting.

import type {
  ComponentType,
  FulfilmentMethod,
  ItemType,
  PaymentStatus,
} from "@/lib/direct-order-types";
import type { OutstandingWarning, PackagingStatus } from "@/lib/direct-dispatch-status";

// ─── Row inputs (already loaded from the DB by the service layer) ─────────────

export type SnapshotItem = {
  id: string;
  item_type: ItemType;
  name_snapshot: string;
  quantity: number;
};

export type SnapshotComponent = {
  direct_order_item_id: string;
  component_type: ComponentType;
  name_snapshot: string;
  quantity: number; // per single item unit
  cut: string | null;
  size: string | null;
  subtype: string | null;
  operational_treatment: "kitchen_line" | "protein_line" | "addon_summary";
};

export type OperationalLineRow = {
  meal: string; // canonical or raw ('' for a protein-carrier line)
  side_name: string | null;
  swallow_name: string | null;
  quantity: number;
  line_notes: string | null;
  proteins: Array<{
    protein_type: string;
    quantity: number; // per-meal
    cut: string | null;
    size: string | null;
    subtype: string | null;
  }>;
};

// ─── Output shapes ────────────────────────────────────────────────────────────

export type ManifestComponentLine = {
  componentType: ComponentType;
  name: string;
  perItem: number;
  total: number; // item.quantity × per-item
  cut: string | null;
  size: string | null;
  subtype: string | null;
};

export type ManifestItem = {
  itemType: ItemType;
  name: string;
  quantity: number;
  /** Combo contents / customised components (proteins, sides, swallows, etc.). */
  contents: ManifestComponentLine[];
};

export type ManifestProtein = {
  type: string;
  label: string;
  total: number; // line.quantity × per-meal
};

export type ManifestOperationalLine = {
  meal: string;
  side: string | null;
  swallow: string | null;
  quantity: number;
  proteins: ManifestProtein[];
  notes: string | null;
};

export type ManifestOrderInput = {
  orderId: string;
  orderReference: string;
  serviceDate: string;
  customerName: string;
  mobileNormalized: string;
  fulfilmentMethod: FulfilmentMethod;
  deliveryZone: string | null;
  deliveryAddress: string | null;
  pickupIndicator: boolean;
  items: SnapshotItem[];
  components: SnapshotComponent[];
  operationalLines: OperationalLineRow[];
  packagingNotes: string | null;
  customerNotes: string | null;
  internalNotes: string | null;
  paymentStatus: PaymentStatus;
  outstanding: OutstandingWarning;
  productionReleased: boolean;
  packagingStatus: PackagingStatus;
  dispatchStatus: string;
  driverName: string | null;
  batchReference: string | null;
  routeLabel: string | null;
  packageCount: number | null;
};

export type ManifestOrder = ManifestOrderInput & {
  readonly source: "Direct Customer";
  manifestItems: ManifestItem[];
  operational: ManifestOperationalLine[];
  /** Drinks / extras that create no kitchen line (from the snapshot). */
  addons: ManifestComponentLine[];
};

// ─── Builders ─────────────────────────────────────────────────────────────────

function proteinLabel(p: { protein_type: string; cut: string | null; size: string | null; subtype: string | null }): string {
  return [p.subtype, p.size, p.cut, p.protein_type].filter(Boolean).join(" ");
}

/** Build the per-order snapshot item view with correct multiplied quantities. */
export function buildManifestItems(
  items: SnapshotItem[],
  components: SnapshotComponent[],
): { manifestItems: ManifestItem[]; addons: ManifestComponentLine[] } {
  const byItem = new Map<string, SnapshotComponent[]>();
  for (const c of components) {
    const list = byItem.get(c.direct_order_item_id) ?? [];
    list.push(c);
    byItem.set(c.direct_order_item_id, list);
  }

  const manifestItems: ManifestItem[] = items.map((it) => ({
    itemType: it.item_type,
    name: it.name_snapshot,
    quantity: it.quantity,
    contents: (byItem.get(it.id) ?? []).map((c) => ({
      componentType: c.component_type,
      name: c.name_snapshot,
      perItem: c.quantity,
      total: round2(c.quantity * it.quantity),
      cut: c.cut,
      size: c.size,
      subtype: c.subtype,
    })),
  }));

  // Drinks / extras (add-on-summary) surfaced separately so they are never lost.
  const addons: ManifestComponentLine[] = [];
  for (const it of items) {
    for (const c of byItem.get(it.id) ?? []) {
      if (c.operational_treatment === "addon_summary") {
        addons.push({
          componentType: c.component_type,
          name: c.name_snapshot,
          perItem: c.quantity,
          total: round2(c.quantity * it.quantity),
          cut: c.cut,
          size: c.size,
          subtype: c.subtype,
        });
      }
    }
  }
  return { manifestItems, addons };
}

/** Build the released-production packing lines with multiplied protein totals. */
export function buildOperationalLines(rows: OperationalLineRow[]): ManifestOperationalLine[] {
  return rows.map((r) => ({
    meal: r.meal === "" ? "Standalone Protein" : r.meal,
    side: r.side_name,
    swallow: r.swallow_name,
    quantity: r.quantity,
    notes: r.line_notes,
    proteins: r.proteins.map((p) => ({
      type: p.protein_type,
      label: proteinLabel(p),
      total: round2(p.quantity * r.quantity),
    })),
  }));
}

export function buildManifestOrder(input: ManifestOrderInput): ManifestOrder {
  const { manifestItems, addons } = buildManifestItems(input.items, input.components);
  return {
    ...input,
    source: "Direct Customer",
    manifestItems,
    addons,
    operational: buildOperationalLines(input.operationalLines),
  };
}

// ─── Grouping / sorting (Part E) ──────────────────────────────────────────────

export type ManifestGroup = {
  key: string;
  fulfilmentMethod: FulfilmentMethod;
  deliveryZone: string | null;
  routeOrDriver: string | null;
  orders: ManifestOrder[];
};

export type GroupedManifest = {
  serviceDate: string | null;
  deliveryGroups: ManifestGroup[];
  pickupGroup: ManifestOrder[]; // pickups in their own section
  totalOrders: number;
};

/**
 * Group + sort into a stable packaging sequence:
 *   deliveries → zone → route/driver → customer name → order reference,
 * with pickups in a separate section (Part E).
 */
export function groupManifest(orders: ManifestOrder[]): GroupedManifest {
  const deliveries = orders.filter((o) => o.fulfilmentMethod === "delivery" && !o.pickupIndicator);
  const pickups = orders.filter((o) => o.fulfilmentMethod === "pickup" || o.pickupIndicator);

  const cmp = (a: ManifestOrder, b: ManifestOrder) =>
    (a.deliveryZone ?? "~").localeCompare(b.deliveryZone ?? "~") ||
    (a.routeLabel ?? a.driverName ?? "~").localeCompare(b.routeLabel ?? b.driverName ?? "~") ||
    a.customerName.localeCompare(b.customerName) ||
    a.orderReference.localeCompare(b.orderReference);

  deliveries.sort(cmp);

  const groups = new Map<string, ManifestGroup>();
  for (const o of deliveries) {
    const routeOrDriver = o.routeLabel ?? o.driverName ?? null;
    const key = `${o.deliveryZone ?? "Unzoned"}|${routeOrDriver ?? "Unassigned"}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        fulfilmentMethod: "delivery",
        deliveryZone: o.deliveryZone,
        routeOrDriver,
        orders: [],
      };
      groups.set(key, g);
    }
    g.orders.push(o);
  }

  pickups.sort(
    (a, b) =>
      a.customerName.localeCompare(b.customerName) ||
      a.orderReference.localeCompare(b.orderReference),
  );

  return {
    serviceDate: orders[0]?.serviceDate ?? null,
    deliveryGroups: [...groups.values()],
    pickupGroup: pickups,
    totalOrders: orders.length,
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
