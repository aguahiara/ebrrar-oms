import { describe, it, expect } from "vitest";
import {
  evaluateReleasePreconditions,
  type ReleasePreconditionInput,
} from "../direct-order-release-preconditions";

const base = (over: Partial<ReleasePreconditionInput> = {}): ReleasePreconditionInput => ({
  orderExists: true,
  alreadyExploded: false,
  fulfilmentStatus: "submitted",
  hasCurrentItems: true,
  systemCustomerExists: true,
  portionProfileStatus: "Active",
  unmappedComponents: [],
  ...over,
});

describe("release payment gate (Section K — payment ≠ production)", () => {
  it("a PAID order releases normally, no override needed (O.25)", () => {
    const d = evaluateReleasePreconditions(base({ paymentStatus: "paid" }));
    expect(d.canRelease).toBe(true);
    expect(d.requiresPaymentOverride).toBe(false);
    expect(d.paymentWarning).toBeNull();
  });

  it("a PENDING order does not release without an override (O.26 warning)", () => {
    const d = evaluateReleasePreconditions(base({ paymentStatus: "payment_pending" }));
    expect(d.canRelease).toBe(false);
    expect(d.requiresPaymentOverride).toBe(true);
    expect(d.paymentWarning).toMatch(/pending/i);
    expect(d.paymentWarning).toMatch(/does NOT mark the order paid/i);
    expect(d.blockers).toEqual([]); // a warning + gate, not a hard config blocker
  });

  it("a PARTIALLY-PAID order requires an override too (O.27)", () => {
    const d = evaluateReleasePreconditions(base({ paymentStatus: "partially_paid" }));
    expect(d.canRelease).toBe(false);
    expect(d.requiresPaymentOverride).toBe(true);
    expect(d.paymentWarning).toMatch(/partial/i);
  });

  it("override WITHOUT a reason is rejected (O.29)", () => {
    const d = evaluateReleasePreconditions(
      base({ paymentStatus: "payment_pending", paymentOverrideProvided: true, paymentOverrideReason: "  " }),
    );
    expect(d.canRelease).toBe(false);
    expect(d.blockers.some((b) => /reason is required/i.test(b))).toBe(true);
  });

  it("override WITH a reason allows release; decision never marks the order paid (O.28, O.30)", () => {
    const d = evaluateReleasePreconditions(
      base({
        paymentStatus: "payment_pending",
        paymentOverrideProvided: true,
        paymentOverrideReason: "Paying on collection, authorised by manager",
      }),
    );
    expect(d.canRelease).toBe(true);
    expect(d.requiresPaymentOverride).toBe(true); // still surfaced as an override
    // The decision object carries no notion of marking payment — it only gates release.
    expect(JSON.stringify(d)).not.toMatch(/"payment_status"\s*:\s*"paid"/);
  });

  it("the payment gate never overrides a hard config blocker (Draft profile still blocks)", () => {
    const d = evaluateReleasePreconditions(
      base({
        portionProfileStatus: "Draft",
        paymentStatus: "payment_pending",
        paymentOverrideProvided: true,
        paymentOverrideReason: "ok",
      }),
    );
    expect(d.canRelease).toBe(false);
    expect(d.blockers.some((b) => /activated/i.test(b))).toBe(true);
  });

  it("payment status defaults to paid when omitted → Activity 7 behaviour unchanged (O.34)", () => {
    const d = evaluateReleasePreconditions(base());
    expect(d.canRelease).toBe(true);
    expect(d.requiresPaymentOverride).toBe(false);
  });
});
