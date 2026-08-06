import { describe, it, expect } from "vitest";
import {
  isValidPackagingTransition,
  isPackagingVerified,
  isValidDeliveryTransition,
  isValidPickupTransition,
  isTerminalDispatch,
  outstandingWarning,
} from "../direct-dispatch-status";

describe("packaging state machine (Parts G, S.14/S.15)", () => {
  it("allows the forward chain", () => {
    expect(isValidPackagingTransition("pending", "in_preparation")).toBe(true);
    expect(isValidPackagingTransition("in_preparation", "packed")).toBe(true);
    expect(isValidPackagingTransition("packed", "verified")).toBe(true);
    expect(isValidPackagingTransition("verified", "ready_for_dispatch")).toBe(true);
    expect(isValidPackagingTransition("ready_for_dispatch", "handed_over")).toBe(true);
  });
  it("rejects backward / skip transitions", () => {
    expect(isValidPackagingTransition("verified", "pending")).toBe(false);
    expect(isValidPackagingTransition("pending", "packed")).toBe(false);
    expect(isValidPackagingTransition("packed", "handed_over")).toBe(false);
    expect(isValidPackagingTransition("handed_over", "handed_over")).toBe(false);
  });
  it("verification gate is satisfied only at/after verified", () => {
    expect(isPackagingVerified("packed")).toBe(false);
    expect(isPackagingVerified("verified")).toBe(true);
    expect(isPackagingVerified("ready_for_dispatch")).toBe(true);
    expect(isPackagingVerified("handed_over")).toBe(true);
  });
});

describe("delivery dispatch machine (Part K)", () => {
  it("permits the delivery lifecycle", () => {
    expect(isValidDeliveryTransition("pending", "assigned")).toBe(true);
    expect(isValidDeliveryTransition("assigned", "dispatched")).toBe(true);
    expect(isValidDeliveryTransition("dispatched", "delivered")).toBe(true);
    expect(isValidDeliveryTransition("dispatched", "delivery_failed")).toBe(true);
  });
  it("delivered/collected/cancelled are terminal (S.31)", () => {
    expect(isValidDeliveryTransition("delivered", "dispatched")).toBe(false);
    expect(isTerminalDispatch("delivered")).toBe(true);
    expect(isTerminalDispatch("collected")).toBe(true);
    expect(isTerminalDispatch("cancelled")).toBe(true);
    expect(isTerminalDispatch("dispatched")).toBe(false);
  });
});

describe("pickup dispatch machine (Part H/K)", () => {
  it("permits the pickup lifecycle and forbids delivery-only states", () => {
    expect(isValidPickupTransition("pending", "preparing")).toBe(true);
    expect(isValidPickupTransition("preparing", "ready_for_pickup")).toBe(true);
    expect(isValidPickupTransition("ready_for_pickup", "collected")).toBe(true);
    expect(isValidPickupTransition("collected", "ready_for_pickup")).toBe(false);
  });
});

describe("outstanding-payment warning (Part N, S.36)", () => {
  it("paid orders read clearly as paid with no warning", () => {
    const w = outstandingWarning({ paymentStatus: "paid", balanceDue: 0 });
    expect(w.outstanding).toBe(false);
    expect(w.label).toBe("Paid");
  });
  it("pending and partial show an outstanding warning with balance", () => {
    expect(outstandingWarning({ paymentStatus: "payment_pending", balanceDue: 5000 })).toMatchObject({
      outstanding: true,
      balanceDue: 5000,
      label: "Unpaid",
    });
    expect(outstandingWarning({ paymentStatus: "partially_paid", balanceDue: 1500 })).toMatchObject({
      outstanding: true,
      label: "Part-paid",
    });
  });
  it("waived is not outstanding", () => {
    expect(outstandingWarning({ paymentStatus: "waived", balanceDue: 0 }).outstanding).toBe(false);
  });
});
