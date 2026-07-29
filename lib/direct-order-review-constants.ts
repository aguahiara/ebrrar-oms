// Pure constants for the direct-order review workflow. No imports, no server-only
// — safe to use from client components and unit tests as well as server code.

import type { FulfilmentStatus } from "./direct-order-types";

/** Source label shown against every direct order in the review workflow. */
export const DIRECT_ORDER_SOURCE_LABEL = "Direct Customer";

/** Non-production review actions and the fulfilment status each targets. */
export type ReviewAction = "hold" | "unhold" | "reject";

export const REVIEW_ACTION_TARGET: Record<ReviewAction, FulfilmentStatus> = {
  hold: "on_hold",
  // Schema-consistent "return from hold": on_hold → under_review (the tested
  // FULFILMENT_TRANSITIONS machine does not permit returning to 'submitted').
  unhold: "under_review",
  reject: "declined",
};
