import { describe, it, expect } from "vitest";
import { REVIEW_ACTION_TARGET } from "../direct-order-review-constants";
import { isValidFulfilmentTransition } from "../direct-order-types";

describe("review action → status transitions", () => {
  it("hold moves an active order to on_hold from any reviewable state (N.6)", () => {
    expect(REVIEW_ACTION_TARGET.hold).toBe("on_hold");
    for (const from of ["submitted", "under_review", "confirmed"] as const) {
      expect(isValidFulfilmentTransition(from, REVIEW_ACTION_TARGET.hold)).toBe(true);
    }
  });

  it("return-from-hold (unhold) moves on_hold → under_review (N.7)", () => {
    expect(REVIEW_ACTION_TARGET.unhold).toBe("under_review");
    expect(isValidFulfilmentTransition("on_hold", REVIEW_ACTION_TARGET.unhold)).toBe(true);
  });

  it("reject declines a reviewable/held order (N.8)", () => {
    expect(REVIEW_ACTION_TARGET.reject).toBe("declined");
    for (const from of ["submitted", "under_review", "confirmed", "on_hold"] as const) {
      expect(isValidFulfilmentTransition(from, REVIEW_ACTION_TARGET.reject)).toBe(true);
    }
  });

  it("rejects invalid transitions (N.9): cannot hold/return/reject a released order", () => {
    expect(isValidFulfilmentTransition("approved_for_production", "on_hold")).toBe(false);
    expect(isValidFulfilmentTransition("approved_for_production", "declined")).toBe(false);
    // Cannot 'unhold' something that is not on hold.
    expect(isValidFulfilmentTransition("submitted", "under_review")).toBe(true); // sanity
    expect(isValidFulfilmentTransition("delivered", "under_review")).toBe(false);
    expect(isValidFulfilmentTransition("declined", "on_hold")).toBe(false);
  });
});
