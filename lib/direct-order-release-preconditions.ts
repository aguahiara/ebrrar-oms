// Pure, database-free evaluation of whether a direct order may be released to
// production (exploded into order_batch / order_line / order_protein_lines).
// The server gathers the facts; this turns them into a decision + human-readable
// blockers/warnings. Mirrors lib/ordering-link-readiness.ts (pure + unit-tested).
//
// A DRAFT (or missing) Direct Customers portion profile BLOCKS release — direct
// orders must never silently enter kitchen production against unreviewed
// quantities. An already-exploded order is reported as `alreadyReleased` (an
// idempotent no-op success), never as an error.

import type { FulfilmentStatus, PaymentStatus } from "./direct-order-types";
import type { PortionProfileStatus } from "./ordering-link-readiness";

/** Statuses from which a first production release is permitted. */
export const RELEASABLE_FROM: FulfilmentStatus[] = ["submitted", "under_review", "confirmed"];

export function canReleaseFromStatus(status: FulfilmentStatus): boolean {
  return RELEASABLE_FROM.includes(status);
}

export type ReleasePreconditionInput = {
  orderExists: boolean;
  /** exploded_at OR order_batch_id already set. */
  alreadyExploded: boolean;
  fulfilmentStatus: FulfilmentStatus;
  /** At least one current (is_current) item exists. */
  hasCurrentItems: boolean;
  /** The Direct Customers system customer row exists. */
  systemCustomerExists: boolean;
  /** Status of the Direct Customers portion profile. */
  portionProfileStatus: PortionProfileStatus;
  /**
   * Names of production-counted components (kitchen_line, non-addon) in the order
   * that lack a meal-category mapping — the kitchen cannot classify them. Blocks.
   */
  unmappedComponents: string[];
  // ── Payment gate (Activity 8A). Optional: defaults keep it non-blocking. ──
  /** Order payment status. Defaults to "paid" (no override needed) when omitted. */
  paymentStatus?: PaymentStatus;
  /** Whether the operator supplied an explicit unpaid-release override. */
  paymentOverrideProvided?: boolean;
  /** The reason accompanying the override (mandatory when overriding). */
  paymentOverrideReason?: string | null;
};

export type ReleaseDecision = {
  /** True when a NEW explosion may proceed. */
  canRelease: boolean;
  /** True when the order was already exploded (idempotent no-op success). */
  alreadyReleased: boolean;
  /** Hard reasons that block release (empty when canRelease or alreadyReleased). */
  blockers: string[];
  /** Non-blocking notes (e.g. add-on-only order produces no kitchen lines). */
  warnings: string[];
  /** The single message to surface prominently for a Draft/None portion profile. */
  portionProfileMessage: string | null;
  /** True when payment is pending/partial — release needs an audited override. */
  requiresPaymentOverride: boolean;
  /** Prominent payment warning shown when an override is required (else null). */
  paymentWarning: string | null;
};

const DRAFT_PROFILE_MESSAGE =
  "The Direct Customers portion profile must be reviewed and activated before " +
  "direct orders can enter kitchen production. It is currently {status}. " +
  "Activate it from Portion Profiles, then release again.";

export function evaluateReleasePreconditions(
  input: ReleasePreconditionInput,
): ReleaseDecision {
  const blockers: string[] = [];
  const warnings: string[] = [];
  let portionProfileMessage: string | null = null;

  if (!input.orderExists) {
    return {
      canRelease: false,
      alreadyReleased: false,
      blockers: ["Order not found."],
      warnings: [],
      portionProfileMessage: null,
      requiresPaymentOverride: false,
      paymentWarning: null,
    };
  }

  // Already exploded → idempotent success, never an error, never a second batch.
  if (input.alreadyExploded) {
    return {
      canRelease: false,
      alreadyReleased: true,
      blockers: [],
      warnings: ["This order has already been released to production."],
      portionProfileMessage: null,
      requiresPaymentOverride: false,
      paymentWarning: null,
    };
  }

  if (!canReleaseFromStatus(input.fulfilmentStatus)) {
    if (input.fulfilmentStatus === "on_hold") {
      blockers.push("Order is on hold — return it to review before releasing.");
    } else {
      blockers.push(`Order cannot be released from status "${input.fulfilmentStatus}".`);
    }
  }

  if (!input.hasCurrentItems) {
    blockers.push("Order has no current items to release.");
  }

  if (!input.systemCustomerExists) {
    blockers.push("The Direct Customers system customer is not configured.");
  }

  if (input.portionProfileStatus !== "Active") {
    portionProfileMessage = DRAFT_PROFILE_MESSAGE.replace(
      "{status}",
      input.portionProfileStatus,
    );
    blockers.push(portionProfileMessage);
  }

  if (input.unmappedComponents.length > 0) {
    blockers.push(
      `Missing meal-category mapping for: ${input.unmappedComponents.join(", ")}. ` +
        "Map these components before releasing.",
    );
  }

  // ── Payment gate (Section K): payment and production stay separate. A pending
  //    or partially-paid order is NOT hard-blocked; it needs an explicit,
  //    audited override (with a reason). The override never marks the order paid.
  const paymentStatus: PaymentStatus = input.paymentStatus ?? "paid";
  const isUnpaid = paymentStatus === "payment_pending" || paymentStatus === "partially_paid";
  const requiresPaymentOverride = isUnpaid;
  let paymentWarning: string | null = null;
  let paymentGateSatisfied = true;
  if (isUnpaid) {
    paymentWarning =
      `Payment is ${paymentStatus === "payment_pending" ? "pending" : "partial"}. ` +
      "Releasing to production requires an authorised unpaid-release override with a " +
      "reason — this does NOT mark the order paid.";
    if (input.paymentOverrideProvided) {
      if (!input.paymentOverrideReason?.trim()) {
        blockers.push("An override reason is required to release an unpaid order.");
        paymentGateSatisfied = false;
      }
    } else {
      paymentGateSatisfied = false;
    }
  }

  return {
    canRelease: blockers.length === 0 && paymentGateSatisfied,
    alreadyReleased: false,
    blockers,
    warnings,
    portionProfileMessage,
    requiresPaymentOverride,
    paymentWarning,
  };
}
