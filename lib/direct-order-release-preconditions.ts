// Pure, database-free evaluation of whether a direct order may be released to
// production (exploded into order_batch / order_line / order_protein_lines).
// The server gathers the facts; this turns them into a decision + human-readable
// blockers/warnings. Mirrors lib/ordering-link-readiness.ts (pure + unit-tested).
//
// A DRAFT (or missing) Direct Customers portion profile BLOCKS release — direct
// orders must never silently enter kitchen production against unreviewed
// quantities. An already-exploded order is reported as `alreadyReleased` (an
// idempotent no-op success), never as an error.

import type { FulfilmentStatus } from "./direct-order-types";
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

  return {
    canRelease: blockers.length === 0,
    alreadyReleased: false,
    blockers,
    warnings,
    portionProfileMessage,
  };
}
