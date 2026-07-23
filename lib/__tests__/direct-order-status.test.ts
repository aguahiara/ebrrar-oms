import { describe, expect, it } from "vitest";
import {
  buildDirectOrderIdempotencyKey,
  buildItemSignature,
  computeAmountPaid,
  computePaymentStatus,
  contributesToProduction,
  isTerminalFulfilment,
  isValidDispatchTransition,
  isValidFulfilmentTransition,
  type FulfilmentStatus,
} from "../direct-order-types";

describe("fulfilment transitions", () => {
  it("allows the primary happy path", () => {
    const path: [FulfilmentStatus, FulfilmentStatus][] = [
      ["submitted", "under_review"],
      ["under_review", "confirmed"],
      ["confirmed", "approved_for_production"],
      ["approved_for_production", "in_production"],
      ["in_production", "packed"],
      ["packed", "dispatched"],
      ["dispatched", "delivered"],
    ];
    for (const [from, to] of path) {
      expect(isValidFulfilmentTransition(from, to)).toBe(true);
    }
  });

  it("rejects skipping straight from submitted to production", () => {
    expect(isValidFulfilmentTransition("submitted", "approved_for_production")).toBe(false);
    expect(isValidFulfilmentTransition("submitted", "delivered")).toBe(false);
  });

  it("treats delivered, declined and cancelled as terminal", () => {
    expect(isTerminalFulfilment("delivered")).toBe(true);
    expect(isTerminalFulfilment("declined")).toBe(true);
    expect(isTerminalFulfilment("cancelled")).toBe(true);
    expect(isValidFulfilmentTransition("delivered", "dispatched")).toBe(false);
  });

  it("allows cancellation from approved_for_production but not from delivered", () => {
    expect(isValidFulfilmentTransition("approved_for_production", "cancelled")).toBe(true);
    expect(isValidFulfilmentTransition("delivered", "cancelled")).toBe(false);
  });

  it("marks only approved-and-later statuses as production-contributing", () => {
    expect(contributesToProduction("approved_for_production")).toBe(true);
    expect(contributesToProduction("in_production")).toBe(true);
    expect(contributesToProduction("delivered")).toBe(true);
    expect(contributesToProduction("submitted")).toBe(false);
    expect(contributesToProduction("under_review")).toBe(false);
    expect(contributesToProduction("confirmed")).toBe(false);
    expect(contributesToProduction("cancelled")).toBe(false);
  });
});

describe("dispatch transitions", () => {
  it("allows pending → dispatched → delivered", () => {
    expect(isValidDispatchTransition("pending", "dispatched")).toBe(true);
    expect(isValidDispatchTransition("dispatched", "delivered")).toBe(true);
  });
  it("rejects delivered → pending", () => {
    expect(isValidDispatchTransition("delivered", "pending")).toBe(false);
  });
  it("allows a failed delivery to be retried or returned", () => {
    expect(isValidDispatchTransition("failed", "assigned")).toBe(true);
    expect(isValidDispatchTransition("failed", "returned")).toBe(true);
  });
});

describe("payment status calculation", () => {
  it("is pending when nothing is paid", () => {
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 0 })).toBe("payment_pending");
  });
  it("is partially_paid for a part payment", () => {
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 10000 })).toBe("partially_paid");
  });
  it("is paid when the balance is cleared or overpaid", () => {
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 27000 })).toBe("paid");
    expect(computePaymentStatus({ grandTotal: 27000, amountPaid: 30000 })).toBe("paid");
  });
});

describe("computeAmountPaid", () => {
  it("nets payments against refunds and reversals", () => {
    const paid = computeAmountPaid([
      { txn_type: "payment", amount: 20000 },
      { txn_type: "payment", amount: 5000 },
      { txn_type: "refund", amount: 3000 },
      { txn_type: "reversal", amount: 2000 },
    ]);
    expect(paid).toBe(20000);
  });
});

describe("idempotency key", () => {
  it("is stable for the same logical submission", () => {
    const sig = buildItemSignature([
      { ref: "combo:jollof", quantity: 3 },
      { ref: "custom:1", quantity: 1 },
    ]);
    const a = buildDirectOrderIdempotencyKey({ mobileNormalized: "2348012345678", serviceDay: "2026-07-27", linkId: "L1", itemSignature: sig });
    const b = buildDirectOrderIdempotencyKey({ mobileNormalized: "2348012345678", serviceDay: "2026-07-27", linkId: "L1", itemSignature: sig });
    expect(a).toBe(b);
  });

  it("is order-independent for the item signature", () => {
    const s1 = buildItemSignature([
      { ref: "combo:jollof", quantity: 3 },
      { ref: "custom:1", quantity: 1 },
    ]);
    const s2 = buildItemSignature([
      { ref: "custom:1", quantity: 1 },
      { ref: "combo:jollof", quantity: 3 },
    ]);
    expect(s1).toBe(s2);
  });

  it("differs when the order content changes", () => {
    const base = { mobileNormalized: "2348012345678", serviceDay: "2026-07-27", linkId: "L1" };
    const a = buildDirectOrderIdempotencyKey({ ...base, itemSignature: buildItemSignature([{ ref: "combo:jollof", quantity: 3 }]) });
    const b = buildDirectOrderIdempotencyKey({ ...base, itemSignature: buildItemSignature([{ ref: "combo:jollof", quantity: 4 }]) });
    expect(a).not.toBe(b);
  });
});
