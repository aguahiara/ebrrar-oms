// Pure revision-diff + amendment-planning helpers for Activity 8D. No database
// or server import — unit-testable in isolation. Powers the revision-history diff
// UI (added / removed / quantity / price changes) and computes whether an
// amendment is production-relevant (affects cooked-meal totals) vs add-on only.

export type RevisionItem = {
  name: string;
  itemType: string;
  quantity: number;
  lineTotal: number;
};

export type RevisionSnapshot = {
  revisionNo: number;
  items: RevisionItem[];
  subtotal: number;
};

export type ItemDiff = {
  added: RevisionItem[];
  removed: RevisionItem[];
  quantityChanged: Array<{ name: string; from: number; to: number }>;
  priceChanged: Array<{ name: string; from: number; to: number }>;
};

/** Diff two revisions' item sets, keyed by item name. */
export function buildRevisionDiff(prev: RevisionSnapshot, curr: RevisionSnapshot): ItemDiff {
  const prevByName = groupByName(prev.items);
  const currByName = groupByName(curr.items);

  const added: RevisionItem[] = [];
  const removed: RevisionItem[] = [];
  const quantityChanged: ItemDiff["quantityChanged"] = [];
  const priceChanged: ItemDiff["priceChanged"] = [];

  for (const [name, cur] of currByName) {
    const old = prevByName.get(name);
    if (!old) {
      added.push(cur);
      continue;
    }
    if (old.quantity !== cur.quantity) {
      quantityChanged.push({ name, from: old.quantity, to: cur.quantity });
    }
    if (round2(old.lineTotal) !== round2(cur.lineTotal)) {
      priceChanged.push({ name, from: round2(old.lineTotal), to: round2(cur.lineTotal) });
    }
  }
  for (const [name, old] of prevByName) {
    if (!currByName.has(name)) removed.push(old);
  }
  return { added, removed, quantityChanged, priceChanged };
}

function groupByName(items: RevisionItem[]): Map<string, RevisionItem> {
  // Aggregate duplicate names into one logical line (quantities summed).
  const m = new Map<string, RevisionItem>();
  for (const it of items) {
    const cur = m.get(it.name);
    if (cur) {
      cur.quantity += it.quantity;
      cur.lineTotal = round2(cur.lineTotal + it.lineTotal);
    } else {
      m.set(it.name, { ...it });
    }
  }
  return m;
}

// ─── Amendment planning (pure) ────────────────────────────────────────────────

export type CurrentItem = {
  id: string;
  item_type: string;
  direct_combo_id: string | null;
  name_snapshot: string;
  description_snapshot: string | null;
  image_ref_snapshot: string | null;
  quantity: number;
  unit_price_snapshot: number;
  price_source: string;
  currency: string;
  sort_order: number;
};

export type CurrentComponent = {
  direct_order_item_id: string;
  component_type: string;
  source_kind: string;
  menu_item_id: string | null;
  menu_component_id: string | null;
  name_snapshot: string;
  quantity: number;
  cut: string | null;
  size: string | null;
  subtype: string | null;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  retail_price_id: string | null;
  is_priced: boolean;
  operational_treatment: string;
  sort_order: number;
};

/** One entry of the desired new current set — clone a source item at a quantity. */
export type AmendmentEntry = { sourceItemId: string; quantity: number };

export type PlannedRevisionItem = {
  item_type: string;
  direct_combo_id: string | null;
  name_snapshot: string;
  description_snapshot: string | null;
  image_ref_snapshot: string | null;
  quantity: number;
  unit_price_snapshot: number;
  line_total_snapshot: number;
  price_source: string;
  currency: string;
  sort_order: number;
  components: Array<Omit<CurrentComponent, "direct_order_item_id">>;
};

/**
 * Build the new priced item set for create_direct_order_revision from the desired
 * entries, cloning each source item's priced component snapshot and re-scaling the
 * item line total by the new quantity. Component per-unit prices are NEVER
 * re-priced (no silent re-pricing of history). Throws on an unknown source item or
 * a non-positive quantity.
 */
export function planAmendment(
  current: { items: CurrentItem[]; components: CurrentComponent[] },
  entries: AmendmentEntry[],
): { items: PlannedRevisionItem[]; subtotal: number; productionImpact: boolean } {
  const itemById = new Map(current.items.map((i) => [i.id, i]));
  const compsByItem = new Map<string, CurrentComponent[]>();
  for (const c of current.components) {
    const list = compsByItem.get(c.direct_order_item_id) ?? [];
    list.push(c);
    compsByItem.set(c.direct_order_item_id, list);
  }

  const planned: PlannedRevisionItem[] = [];
  let subtotal = 0;
  for (const [idx, e] of entries.entries()) {
    const src = itemById.get(e.sourceItemId);
    if (!src) throw new Error(`Unknown item ${e.sourceItemId}`);
    if (!Number.isInteger(e.quantity) || e.quantity <= 0) {
      throw new Error("Quantity must be a positive integer");
    }
    const lineTotal = round2(src.unit_price_snapshot * e.quantity);
    subtotal = round2(subtotal + lineTotal);
    planned.push({
      item_type: src.item_type,
      direct_combo_id: src.direct_combo_id,
      name_snapshot: src.name_snapshot,
      description_snapshot: src.description_snapshot,
      image_ref_snapshot: src.image_ref_snapshot,
      quantity: e.quantity,
      unit_price_snapshot: src.unit_price_snapshot,
      line_total_snapshot: lineTotal,
      price_source: src.price_source,
      currency: src.currency,
      sort_order: idx,
      components: (compsByItem.get(src.id) ?? []).map((c) => ({
        component_type: c.component_type,
        source_kind: c.source_kind,
        menu_item_id: c.menu_item_id,
        menu_component_id: c.menu_component_id,
        name_snapshot: c.name_snapshot,
        quantity: c.quantity,
        cut: c.cut,
        size: c.size,
        subtype: c.subtype,
        unit_price_snapshot: c.unit_price_snapshot,
        line_total_snapshot: c.line_total_snapshot,
        retail_price_id: c.retail_price_id,
        is_priced: c.is_priced,
        operational_treatment: c.operational_treatment,
        sort_order: c.sort_order,
      })),
    });
  }

  // Production impact: the cooked-meal signature (non-addon components × item qty)
  // changed. A drinks/extras-only change (addon_summary) does NOT affect meal
  // totals (Part H.4).
  const productionImpact = mealSignature(current.items, current.components) !== plannedMealSignature(planned);
  return { items: planned, subtotal, productionImpact };
}

function mealSignature(items: CurrentItem[], comps: CurrentComponent[]): string {
  const qtyById = new Map(items.map((i) => [i.id, i.quantity]));
  const parts: string[] = [];
  for (const c of comps) {
    if (c.operational_treatment === "addon_summary") continue;
    const itemQty = qtyById.get(c.direct_order_item_id) ?? 1;
    parts.push(`${c.component_type}:${c.name_snapshot}:${round2(c.quantity * itemQty)}`);
  }
  return parts.sort().join("|");
}

function plannedMealSignature(items: PlannedRevisionItem[]): string {
  const parts: string[] = [];
  for (const it of items) {
    for (const c of it.components) {
      if (c.operational_treatment === "addon_summary") continue;
      parts.push(`${c.component_type}:${c.name_snapshot}:${round2(c.quantity * it.quantity)}`);
    }
  }
  return parts.sort().join("|");
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
