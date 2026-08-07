// Pure packaging + dispatch state machines for Activity 8B (Direct Customer
// packaging & dispatch). No database import — unit-testable in isolation and the
// single source of truth mirrored by the migration-046 RPCs. The RPCs re-check
// the same transitions under a row lock, so these functions drive the UI/API
// (enable/disable actions, validate before calling) while the DB stays
// authoritative.

// ─── Packaging state machine ──────────────────────────────────────────────────

export const PACKAGING_STATUSES = [
  "pending",
  "in_preparation",
  "packed",
  "verified",
  "ready_for_dispatch",
  "handed_over",
] as const;
export type PackagingStatus = (typeof PACKAGING_STATUSES)[number];

/** Allowed forward packaging transitions. Terminal (handed_over) maps to []. */
export const PACKAGING_TRANSITIONS: Record<PackagingStatus, PackagingStatus[]> = {
  pending: ["in_preparation"],
  in_preparation: ["packed"],
  packed: ["verified"],
  verified: ["ready_for_dispatch"],
  ready_for_dispatch: ["handed_over"],
  handed_over: [],
};

export function isValidPackagingTransition(
  from: PackagingStatus,
  to: PackagingStatus,
): boolean {
  return PACKAGING_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Packaging states that satisfy the pre-dispatch verification gate. */
const VERIFIED_PACKAGING: PackagingStatus[] = ["verified", "ready_for_dispatch", "handed_over"];

export function isPackagingVerified(status: PackagingStatus): boolean {
  return VERIFIED_PACKAGING.includes(status);
}

// ─── Delivery dispatch state machine (Part K) ─────────────────────────────────

export const DELIVERY_DISPATCH_STATUSES = [
  "pending",
  "assigned",
  "ready_for_dispatch",
  "dispatched",
  "delivered",
  "delivery_failed",
  "cancelled",
] as const;
export type DeliveryDispatchStatus = (typeof DELIVERY_DISPATCH_STATUSES)[number];

export const DELIVERY_DISPATCH_TRANSITIONS: Record<DeliveryDispatchStatus, DeliveryDispatchStatus[]> = {
  pending: ["assigned", "ready_for_dispatch", "cancelled"],
  assigned: ["ready_for_dispatch", "dispatched", "cancelled"],
  ready_for_dispatch: ["dispatched", "cancelled"],
  dispatched: ["delivered", "delivery_failed"],
  delivered: [], // terminal for normal users
  delivery_failed: [], // terminal for normal users (reopen is an admin concern)
  cancelled: [],
};

export function isValidDeliveryTransition(
  from: DeliveryDispatchStatus,
  to: DeliveryDispatchStatus,
): boolean {
  return DELIVERY_DISPATCH_TRANSITIONS[from]?.includes(to) ?? false;
}

// ─── Pickup dispatch state machine (Part K) ───────────────────────────────────

export const PICKUP_DISPATCH_STATUSES = [
  "pending",
  "preparing",
  "ready_for_pickup",
  "collected",
  "cancelled",
] as const;
export type PickupDispatchStatus = (typeof PICKUP_DISPATCH_STATUSES)[number];

export const PICKUP_DISPATCH_TRANSITIONS: Record<PickupDispatchStatus, PickupDispatchStatus[]> = {
  pending: ["preparing", "ready_for_pickup", "cancelled"],
  preparing: ["ready_for_pickup", "cancelled"],
  ready_for_pickup: ["collected", "cancelled"],
  collected: [], // terminal
  cancelled: [],
};

export function isValidPickupTransition(
  from: PickupDispatchStatus,
  to: PickupDispatchStatus,
): boolean {
  return PICKUP_DISPATCH_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Terminal (locked for normal users) dispatch states, both methods. */
export function isTerminalDispatch(status: string): boolean {
  return status === "delivered" || status === "collected" || status === "cancelled";
}

// ─── Delivery exceptions (Activity 8C, Part F/G) ──────────────────────────────

export const EXCEPTION_CATEGORIES = [
  "customer_unavailable",
  "incorrect_address",
  "customer_reschedule",
  "access_denied",
  "damaged_package",
  "incomplete_order",
  "payment_issue",
  "vehicle_driver_issue",
  "other",
] as const;
export type ExceptionCategory = (typeof EXCEPTION_CATEGORIES)[number];

export const EXCEPTION_CATEGORY_LABELS: Record<ExceptionCategory, string> = {
  customer_unavailable: "Customer unavailable",
  incorrect_address: "Incorrect address",
  customer_reschedule: "Customer requested reschedule",
  access_denied: "Access denied",
  damaged_package: "Damaged package",
  incomplete_order: "Incomplete order",
  payment_issue: "Payment / collection issue",
  vehicle_driver_issue: "Vehicle or driver issue",
  other: "Other",
};

export function isExceptionCategory(v: string): v is ExceptionCategory {
  return (EXCEPTION_CATEGORIES as readonly string[]).includes(v);
}

export const RESOLUTION_OUTCOMES = [
  "re_dispatch",
  "return_to_pickup",
  "customer_collected",
  "cancelled",
  "undeliverable",
] as const;
export type ResolutionOutcome = (typeof RESOLUTION_OUTCOMES)[number];

export const RESOLUTION_OUTCOME_LABELS: Record<ResolutionOutcome, string> = {
  re_dispatch: "Re-dispatch",
  return_to_pickup: "Return to pickup",
  customer_collected: "Customer collected",
  cancelled: "Cancelled",
  undeliverable: "Closed as undeliverable",
};

export function isResolutionOutcome(v: string): v is ResolutionOutcome {
  return (RESOLUTION_OUTCOMES as readonly string[]).includes(v);
}

/** Pay-on-delivery collection methods (Part I). */
export const COLLECTION_METHODS = ["cash", "pos", "bank_transfer"] as const;
export type CollectionMethod = (typeof COLLECTION_METHODS)[number];
export function isCollectionMethod(v: string): v is CollectionMethod {
  return (COLLECTION_METHODS as readonly string[]).includes(v);
}

// ─── Payment visibility (Part N) ──────────────────────────────────────────────

export type OutstandingWarning = {
  outstanding: boolean;
  balanceDue: number;
  label: string;
};

/**
 * Compute the packaging/dispatch-view payment badge. Paid orders read clearly as
 * paid; pending/partial show an outstanding warning with the balance. This is
 * display-only — dispatch/collection never change payment (enforced in the RPCs).
 */
export function outstandingWarning(input: {
  paymentStatus: string;
  balanceDue: number;
}): OutstandingWarning {
  const balance = Math.round((input.balanceDue + Number.EPSILON) * 100) / 100;
  if (input.paymentStatus === "paid" || input.paymentStatus === "waived") {
    return { outstanding: false, balanceDue: 0, label: input.paymentStatus === "waived" ? "Waived" : "Paid" };
  }
  if (input.paymentStatus === "payment_on_delivery") {
    return { outstanding: balance > 0, balanceDue: balance, label: "Pay on delivery" };
  }
  if (input.paymentStatus === "invoiced") {
    return { outstanding: balance > 0, balanceDue: balance, label: "Invoiced" };
  }
  const outstanding = balance > 0.005;
  return {
    outstanding,
    balanceDue: balance,
    label: input.paymentStatus === "partially_paid" ? "Part-paid" : "Unpaid",
  };
}
