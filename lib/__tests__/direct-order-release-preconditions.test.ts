import { describe, it, expect } from "vitest";
import {
  evaluateReleasePreconditions,
  canReleaseFromStatus,
  RELEASABLE_FROM,
  type ReleasePreconditionInput,
} from "../direct-order-release-preconditions";
import { DIRECT_ORDER_SOURCE_LABEL } from "../direct-order-review-constants";

const ok = (over: Partial<ReleasePreconditionInput> = {}): ReleasePreconditionInput => ({
  orderExists: true,
  alreadyExploded: false,
  fulfilmentStatus: "submitted",
  hasCurrentItems: true,
  systemCustomerExists: true,
  portionProfileStatus: "Active",
  unmappedComponents: [],
  ...over,
});

describe("release preconditions", () => {
  it("allows release when everything is satisfied", () => {
    const d = evaluateReleasePreconditions(ok());
    expect(d.canRelease).toBe(true);
    expect(d.alreadyReleased).toBe(false);
    expect(d.blockers).toEqual([]);
  });

  it("blocks release when the portion profile is Draft (N.10) with an actionable message", () => {
    const d = evaluateReleasePreconditions(ok({ portionProfileStatus: "Draft" }));
    expect(d.canRelease).toBe(false);
    expect(d.portionProfileMessage).toMatch(/reviewed and activated/i);
    expect(d.portionProfileMessage).toMatch(/currently Draft/i);
    expect(d.blockers.some((b) => /activated/i.test(b))).toBe(true);
  });

  it("blocks release when the portion profile is missing (None)", () => {
    const d = evaluateReleasePreconditions(ok({ portionProfileStatus: "None" }));
    expect(d.canRelease).toBe(false);
    expect(d.portionProfileMessage).toMatch(/currently None/);
  });

  it("does NOT auto-activate — a Draft profile simply blocks (no side effect modelled)", () => {
    // Pure function: identical input yields identical output, never mutates.
    const input = ok({ portionProfileStatus: "Draft" });
    const a = evaluateReleasePreconditions(input);
    const b = evaluateReleasePreconditions(input);
    expect(a).toEqual(b);
    expect(input.portionProfileStatus).toBe("Draft");
  });

  it("blocks release when a required meal-category mapping is missing (N.11)", () => {
    const d = evaluateReleasePreconditions(ok({ unmappedComponents: ["Coleslaw"] }));
    expect(d.canRelease).toBe(false);
    expect(d.blockers.some((b) => /Coleslaw/.test(b) && /mapping/i.test(b))).toBe(true);
  });

  it("reports an already-exploded order as an idempotent no-op, never an error", () => {
    const d = evaluateReleasePreconditions(ok({ alreadyExploded: true }));
    expect(d.alreadyReleased).toBe(true);
    expect(d.canRelease).toBe(false);
    expect(d.blockers).toEqual([]);
  });

  it("blocks release from a terminal status", () => {
    for (const s of ["declined", "cancelled", "delivered"] as const) {
      const d = evaluateReleasePreconditions(ok({ fulfilmentStatus: s }));
      expect(d.canRelease).toBe(false);
    }
  });

  it("requires unhold before releasing an on-hold order", () => {
    const d = evaluateReleasePreconditions(ok({ fulfilmentStatus: "on_hold" }));
    expect(d.canRelease).toBe(false);
    expect(d.blockers.some((b) => /on hold/i.test(b))).toBe(true);
  });

  it("blocks release with no current items", () => {
    expect(evaluateReleasePreconditions(ok({ hasCurrentItems: false })).canRelease).toBe(false);
  });

  it("blocks release when the Direct Customers system customer is missing", () => {
    const d = evaluateReleasePreconditions(ok({ systemCustomerExists: false }));
    expect(d.canRelease).toBe(false);
    expect(d.blockers.some((b) => /Direct Customers/.test(b))).toBe(true);
  });

  it("blocks a non-existent order", () => {
    const d = evaluateReleasePreconditions(ok({ orderExists: false }));
    expect(d.canRelease).toBe(false);
    expect(d.blockers).toEqual(["Order not found."]);
  });
});

describe("releasable-from statuses", () => {
  it("permits release only from submitted / under_review / confirmed", () => {
    expect(RELEASABLE_FROM).toEqual(["submitted", "under_review", "confirmed"]);
    expect(canReleaseFromStatus("submitted")).toBe(true);
    expect(canReleaseFromStatus("under_review")).toBe(true);
    expect(canReleaseFromStatus("confirmed")).toBe(true);
    expect(canReleaseFromStatus("on_hold")).toBe(false);
    expect(canReleaseFromStatus("approved_for_production")).toBe(false);
  });
});

describe("source label", () => {
  it("labels the source as Direct Customer (N.3)", () => {
    expect(DIRECT_ORDER_SOURCE_LABEL).toBe("Direct Customer");
  });
});
