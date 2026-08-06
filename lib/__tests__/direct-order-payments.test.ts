import { describe, it, expect } from "vitest";
import {
  validatePaymentAmount,
  summariseReconciliation,
  paymentMethodLabel,
  isSupportedPaymentMethod,
  releaseNeedsPaymentOverride,
  PAYMENT_METHOD_OPTIONS,
  type ReconciliationRow,
} from "../direct-order-payments";
import { computeAmountPaid, computePaymentStatus } from "../direct-order-types";

describe("payment methods (Section D)", () => {
  it("supports exactly Bank Transfer / Cash / POS / Other", () => {
    expect(PAYMENT_METHOD_OPTIONS.map((m) => m.value)).toEqual(["bank_transfer", "cash", "pos", "other"]);
    expect(paymentMethodLabel("bank_transfer")).toBe("Bank Transfer");
    expect(paymentMethodLabel("pos")).toBe("POS");
    expect(isSupportedPaymentMethod("cash")).toBe(true);
    expect(isSupportedPaymentMethod("card")).toBe(false); // no online gateway methods
  });
});

describe("amount validation (mirrors RPC; never clamps)", () => {
  it("rejects zero amount (O.7)", () => {
    expect(validatePaymentAmount({ amount: 0, balanceDue: 100 }).ok).toBe(false);
  });
  it("rejects negative amount (O.8)", () => {
    expect(validatePaymentAmount({ amount: -5, balanceDue: 100 }).ok).toBe(false);
  });
  it("rejects overpayment without clamping (O.9)", () => {
    const r = validatePaymentAmount({ amount: 150, balanceDue: 100 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/exceeds/i);
  });
  it("accepts an exact balance payment and a partial payment", () => {
    expect(validatePaymentAmount({ amount: 100, balanceDue: 100 }).ok).toBe(true);
    expect(validatePaymentAmount({ amount: 40, balanceDue: 100 }).ok).toBe(true);
  });
});

describe("ledger-derived amount + status (Section F)", () => {
  it("full payment → paid, zero balance", () => {
    const paid = computeAmountPaid([{ txn_type: "payment", amount: 2500 }]);
    expect(paid).toBe(2500);
    expect(computePaymentStatus({ grandTotal: 2500, amountPaid: paid })).toBe("paid");
  });
  it("single partial → partially_paid", () => {
    const paid = computeAmountPaid([{ txn_type: "payment", amount: 1000 }]);
    expect(computePaymentStatus({ grandTotal: 2500, amountPaid: paid })).toBe("partially_paid");
  });
  it("multiple partials sum correctly (O.4)", () => {
    const paid = computeAmountPaid([
      { txn_type: "payment", amount: 1000 },
      { txn_type: "payment", amount: 1500 },
    ]);
    expect(paid).toBe(2500);
    expect(computePaymentStatus({ grandTotal: 2500, amountPaid: paid })).toBe("paid");
  });
  it("reversal reduces the net (balance after reversal, O.22)", () => {
    const paid = computeAmountPaid([
      { txn_type: "payment", amount: 1000 },
      { txn_type: "payment", amount: 1500 },
      { txn_type: "reversal", amount: 1000 },
    ]);
    expect(paid).toBe(1500);
    expect(computePaymentStatus({ grandTotal: 2500, amountPaid: paid })).toBe("partially_paid");
  });
  it("no payments → payment_pending", () => {
    expect(computePaymentStatus({ grandTotal: 2500, amountPaid: 0 })).toBe("payment_pending");
  });
});

describe("reconciliation summary (Section J — totals reconcile)", () => {
  const rows: ReconciliationRow[] = [
    { grand_total: 2500, amount_paid: 2500, balance_due: 0, payment_status: "paid" },
    { grand_total: 6000, amount_paid: 1500, balance_due: 4500, payment_status: "partially_paid" },
    { grand_total: 15000, amount_paid: 0, balance_due: 15000, payment_status: "payment_pending" },
  ];
  it("computes totals and counts that reconcile to the ledger", () => {
    const s = summariseReconciliation(rows);
    expect(s.totalOrderValue).toBe(23500);
    expect(s.totalPaid).toBe(4000);
    expect(s.totalOutstanding).toBe(19500);
    expect(s.totalOrderValue).toBe(s.totalPaid + s.totalOutstanding);
    expect(s.paidCount).toBe(1);
    expect(s.partiallyPaidCount).toBe(1);
    expect(s.unpaidCount).toBe(1);
    expect(s.orderCount).toBe(3);
  });
});

describe("release payment gate flag", () => {
  it("only pending/partial require an override", () => {
    expect(releaseNeedsPaymentOverride("payment_pending")).toBe(true);
    expect(releaseNeedsPaymentOverride("partially_paid")).toBe(true);
    expect(releaseNeedsPaymentOverride("paid")).toBe(false);
    expect(releaseNeedsPaymentOverride("waived")).toBe(false);
  });
});
