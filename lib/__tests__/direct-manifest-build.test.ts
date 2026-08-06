import { describe, it, expect } from "vitest";
import {
  buildManifestItems,
  buildOperationalLines,
  buildManifestOrder,
  groupManifest,
  type ManifestOrderInput,
  type SnapshotComponent,
  type SnapshotItem,
} from "../direct-manifest-build";
import { outstandingWarning } from "../direct-dispatch-status";

function comp(partial: Partial<SnapshotComponent> & { direct_order_item_id: string; component_type: SnapshotComponent["component_type"] }): SnapshotComponent {
  return {
    name_snapshot: "X",
    quantity: 1,
    cut: null,
    size: null,
    subtype: null,
    operational_treatment: "kitchen_line",
    ...partial,
  };
}

describe("manifest snapshot quantities (Part F)", () => {
  it("F.1/F.2 combo ×3 shows quantity 3 and multiplies component quantities", () => {
    const items: SnapshotItem[] = [{ id: "i1", item_type: "combo", name_snapshot: "Jollof Combo", quantity: 3 }];
    const components: SnapshotComponent[] = [
      comp({ direct_order_item_id: "i1", component_type: "main", name_snapshot: "Jollof Rice", quantity: 1 }),
      comp({ direct_order_item_id: "i1", component_type: "side", name_snapshot: "Plantain", quantity: 2 }),
    ];
    const { manifestItems } = buildManifestItems(items, components);
    expect(manifestItems[0].quantity).toBe(3);
    const plantain = manifestItems[0].contents.find((c) => c.name === "Plantain")!;
    expect(plantain.total).toBe(6); // 2 per combo × 3 combos
  });

  it("F.3 two proteins per combo × three combos → six proteins (operational)", () => {
    const opLines = buildOperationalLines([
      {
        meal: "Jollof Rice",
        side_name: null,
        swallow_name: null,
        quantity: 3, // order_line.quantity for combo ×3
        line_notes: null,
        proteins: [{ protein_type: "Chicken", quantity: 2, cut: null, size: null, subtype: null }],
      },
    ]);
    expect(opLines[0].proteins[0].total).toBe(6); // 2 per-meal × 3 line qty
  });

  it("F.4 standalone protein quantity stays exact", () => {
    const opLines = buildOperationalLines([
      { meal: "", side_name: null, swallow_name: null, quantity: 1, line_notes: null, proteins: [{ protein_type: "Goat", quantity: 4, cut: null, size: null, subtype: null }] },
    ]);
    expect(opLines[0].meal).toBe("Standalone Protein");
    expect(opLines[0].proteins[0].total).toBe(4);
  });

  it("F.5/F.6 side-only and swallow-only orders remain visible from the snapshot", () => {
    const sideOnly = buildManifestItems(
      [{ id: "s", item_type: "standalone_item", name_snapshot: "Plantain", quantity: 2 }],
      [comp({ direct_order_item_id: "s", component_type: "side", name_snapshot: "Plantain", quantity: 1 })],
    );
    expect(sideOnly.manifestItems[0].contents[0].total).toBe(2);

    const swallowOnly = buildManifestItems(
      [{ id: "w", item_type: "standalone_item", name_snapshot: "Eba", quantity: 1 }],
      [comp({ direct_order_item_id: "w", component_type: "swallow", name_snapshot: "Eba", quantity: 3 })],
    );
    expect(swallowOnly.manifestItems[0].contents[0].total).toBe(3);
  });

  it("F.7 drinks/extras are surfaced separately and never lost", () => {
    const { addons } = buildManifestItems(
      [{ id: "d", item_type: "standalone_item", name_snapshot: "Coke", quantity: 2 }],
      [comp({ direct_order_item_id: "d", component_type: "drink", name_snapshot: "Coke", quantity: 2, operational_treatment: "addon_summary" })],
    );
    expect(addons).toHaveLength(1);
    expect(addons[0].total).toBe(4); // 2 per item × 2 items
  });

  it("F.8/F.9 snapshot and operational views are disjoint (no double count)", () => {
    const input = baseOrder({
      items: [{ id: "i1", item_type: "combo", name_snapshot: "Combo", quantity: 1 }],
      components: [comp({ direct_order_item_id: "i1", component_type: "main", name_snapshot: "Rice", quantity: 1 })],
      operationalLines: [
        { meal: "Rice", side_name: null, swallow_name: null, quantity: 1, line_notes: null, proteins: [] },
      ],
    });
    const order = buildManifestOrder(input);
    // Snapshot item count is independent of operational line count — they are two
    // separate arrays, never summed.
    expect(order.manifestItems).toHaveLength(1);
    expect(order.operational).toHaveLength(1);
  });
});

describe("manifest labelling + grouping (Parts D/E)", () => {
  it("labels the source as Direct Customer", () => {
    expect(buildManifestOrder(baseOrder({})).source).toBe("Direct Customer");
  });

  it("groups deliveries by zone/route and puts pickups in a separate section", () => {
    const orders = [
      buildManifestOrder(baseOrder({ orderId: "a", orderReference: "DCO-1", fulfilmentMethod: "delivery", deliveryZone: "Lekki", pickupIndicator: false })),
      buildManifestOrder(baseOrder({ orderId: "b", orderReference: "DCO-2", fulfilmentMethod: "delivery", deliveryZone: "Yaba", pickupIndicator: false })),
      buildManifestOrder(baseOrder({ orderId: "c", orderReference: "DCO-3", fulfilmentMethod: "pickup", pickupIndicator: true })),
    ];
    const grouped = groupManifest(orders);
    expect(grouped.pickupGroup).toHaveLength(1);
    expect(grouped.deliveryGroups.length).toBe(2);
    // zones sorted: Lekki before Yaba
    expect(grouped.deliveryGroups[0].deliveryZone).toBe("Lekki");
    expect(grouped.totalOrders).toBe(3);
  });
});

function baseOrder(overrides: Partial<ManifestOrderInput>): ManifestOrderInput {
  return {
    orderId: "o1",
    orderReference: "DCO-20260806-0001",
    serviceDate: "2026-08-06",
    customerName: "Ada",
    mobileNormalized: "2348030000001",
    fulfilmentMethod: "delivery",
    deliveryZone: "Lekki",
    deliveryAddress: "1 Road",
    pickupIndicator: false,
    items: [],
    components: [],
    operationalLines: [],
    packagingNotes: null,
    customerNotes: null,
    internalNotes: null,
    paymentStatus: "payment_pending",
    outstanding: outstandingWarning({ paymentStatus: "payment_pending", balanceDue: 0 }),
    productionReleased: true,
    packagingStatus: "pending",
    dispatchStatus: "pending",
    driverName: null,
    batchReference: null,
    routeLabel: null,
    packageCount: null,
    ...overrides,
  };
}
