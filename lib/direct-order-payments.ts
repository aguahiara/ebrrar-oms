// Pure, database-free helpers for Direct Customer Ordering payment administration
// (Activity 8A). No imports of the DB client — unit-testable in isolation.
// The authoritative money maths lives in the transactional RPCs (migration 045);
// these helpers back the UI and validation, and mirror the ledger formula.

import { round2, type PaymentStatus } from "./direct-order-types";

/** The four manual methods supported in 8A (schema value → display label). */
export const PAYMENT_METHOD_OPTIONS = [
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "cash", label: "Cash" },
  { value: "pos", label: "POS" },
  { value: "other", label: "Other" },
] as const;

export type PaymentMethodValue = (typeof PAYMENT_METHOD_OPTIONS)[number]["value"];

export function paymentMethodLabel(value: string): string {
  return PAYMENT_METHOD_OPTIONS.find((m) => m.value === value)?.label ?? value;
}

export function isSupportedPaymentMethod(value: string): value is PaymentMethodValue {
  return PAYMENT_METHOD_OPTIONS.some((m) => m.value === value);
}

// ─── Amount validation (mirrors the RPC guards; never clamps) ─────────────────

export type AmountValidation = { ok: true } | { ok: false; error: string };

export function validatePaymentAmount(input: {
  amount: number;
  balanceDue: number;
}): AmountValidation {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return { ok: false, error: "Payment amount must be greater than zero." };
  }
  if (round2(input.amount) > round2(input.balanceDue) + 0.005) {
    return {
      ok: false,
      error: `Payment of ${input.amount} exceeds the outstanding balance of ${round2(input.balanceDue)}.`,
    };
  }
  return { ok: true };
}

// ─── Reconciliation aggregation (totals must reconcile to the ledger) ─────────

export type ReconciliationRow = {
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  payment_status: PaymentStatus;
};

export type ReconciliationSummary = {
  totalOrderValue: number;
  totalPaid: number;
  totalOutstanding: number;
  unpaidCount: number;
  partiallyPaidCount: number;
  paidCount: number;
  orderCount: number;
};

export function summariseReconciliation(rows: ReconciliationRow[]): ReconciliationSummary {
  let totalOrderValue = 0;
  let totalPaid = 0;
  let totalOutstanding = 0;
  let unpaidCount = 0;
  let partiallyPaidCount = 0;
  let paidCount = 0;

  for (const r of rows) {
    totalOrderValue += Number(r.grand_total);
    totalPaid += Number(r.amount_paid);
    totalOutstanding += Number(r.balance_due);
    if (r.payment_status === "paid") paidCount += 1;
    else if (r.payment_status === "partially_paid") partiallyPaidCount += 1;
    else if (r.payment_status === "payment_pending") unpaidCount += 1;
  }

  return {
    totalOrderValue: round2(totalOrderValue),
    totalPaid: round2(totalPaid),
    totalOutstanding: round2(totalOutstanding),
    unpaidCount,
    partiallyPaidCount,
    paidCount,
    orderCount: rows.length,
  };
}

/** Whether a release requires an explicit unpaid-payment override (Section K). */
export function releaseNeedsPaymentOverride(status: PaymentStatus): boolean {
  return status === "payment_pending" || status === "partially_paid";
}
