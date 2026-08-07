import { describe, it, expect } from "vitest";
import {
  renderRunSheetHtml,
  renderExceptionReportHtml,
  renderReconciliationHtml,
} from "../direct-dispatch-docs";
import type { RunSheet, ExceptionRow, Reconciliation } from "../direct-delivery-ops";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const runSheet: RunSheet = {
  batchReference: "DDB-20260807-001",
  serviceDate: "2026-08-07",
  driverName: "Emeka",
  vehicleRegistration: "LAG-777-AA",
  routeOrZone: "Lekki Route A",
  plannedDispatchTime: "2026-08-07 09:00:00",
  actualDispatchTime: "2026-08-07 09:15:00",
  status: "dispatched",
  stops: [
    {
      sequence: 1,
      orderId: "11111111-2222-3333-4444-555555555555", // must NOT appear in output
      orderReference: "DCO-20260807-0001",
      customerName: "Ada Obi",
      mobile: "2348031234567",
      address: "12 Admiralty Way",
      deliveryInstructions: "Call on arrival",
      packageCount: 2,
      itemSummary: ["Jollof Combo ×3"],
      paymentStatus: "payment_pending",
      amountToCollect: 15000,
      dispatchStatus: "dispatched",
      recipientName: null,
      exceptionNote: null,
    },
  ],
};

describe("run sheet document (Part D/K, O.9/O.10/O.39)", () => {
  const html = renderRunSheetHtml(runSheet);
  it("contains Ebrrar identity, title, batch reference and sequence", () => {
    expect(html).toContain("Ebrrar Kitchen");
    expect(html).toContain("Driver Run Sheet");
    expect(html).toContain("DDB-20260807-001");
    expect(html).toContain("DCO-20260807-0001");
    expect(html).toContain("Ada Obi");
  });
  it("shows the amount to collect and states it is not a tax invoice", () => {
    expect(html).toContain("₦15,000");
    expect(html).toMatch(/NOT a tax invoice/i);
  });
  it("excludes internal UUIDs", () => {
    expect(UUID.test(html)).toBe(false);
  });
});

describe("exception report document (Part K, O.40)", () => {
  const rows: ExceptionRow[] = [
    {
      id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      orderId: "ffffffff-1111-2222-3333-444444444444",
      orderReference: "DCO-20260807-0002",
      customerName: "Bola Ade",
      category: "incorrect_address",
      details: "Gate closed",
      status: "open",
      eligibleForRedispatch: true,
      managementReviewRequired: true,
      nextActionDate: "2026-08-08",
      resolutionOutcome: null,
      resolutionReason: null,
      createdAt: "2026-08-07T10:00:00Z",
      resolvedAt: null,
      dispatchStatus: "delivery_failed",
    },
  ];
  const html = renderExceptionReportHtml("2026-08-07", rows);
  it("contains the title, order reference and the human category label", () => {
    expect(html).toContain("Failed Delivery / Exception Report");
    expect(html).toContain("DCO-20260807-0002");
    expect(html).toContain("Incorrect address");
    expect(html).toContain("mgmt review");
  });
  it("excludes internal UUIDs", () => {
    expect(UUID.test(html)).toBe(false);
  });
});

describe("reconciliation document (Part J/K)", () => {
  const recon: Reconciliation = {
    serviceDate: "2026-08-07",
    rows: [
      {
        driverName: "Emeka",
        batchReference: "DDB-20260807-001",
        orderReference: "DCO-20260807-0001",
        customerName: "Ada Obi",
        amountExpected: 15000,
        amountCollected: 7000,
        methods: ["cash", "pos"],
        references: ["COLL-001"],
        lastCollectionAt: "2026-08-07T11:00:00Z",
        ledgerStatus: "partially_paid",
        variance: 8000,
        reconciliationStatus: "outstanding",
      },
    ],
    totals: { expected: 15000, collected: 7000, outstanding: 8000, cash: 5000, pos: 2000, transfer: 0, unresolvedVariances: 1 },
  };
  const html = renderReconciliationHtml(recon);
  it("shows the ledger-sourced totals and variance", () => {
    expect(html).toContain("Daily Collection Reconciliation");
    expect(html).toContain("Total expected");
    expect(html).toContain("₦15,000");
    expect(html).toContain("₦8,000");
    expect(html).toContain("Unresolved variances");
  });
  it("excludes internal UUIDs", () => {
    expect(UUID.test(html)).toBe(false);
  });
});
