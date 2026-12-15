// Calibration suite written by a human from the spec. It exists to prove every
// seeded bug violates the spec (so none is an "equivalent mutant").
import { describe, expect, it } from "vitest";
import { computeRefund, type Order, type ReturnRequest } from "../../src/refund";

const order: Order = {
  id: "o1",
  deliveredOn: "2026-03-01",
  lines: [
    { sku: "jacket", unitPriceCents: 20000, qty: 1 },
    { sku: "socks", unitPriceCents: 1500, qty: 2 },
    { sku: "clearance", unitPriceCents: 1000, qty: 1, finalSale: true },
  ],
  orderDiscountCents: 2401,
  shippingPaidCents: 899,
};
const req = (p: Partial<ReturnRequest>): ReturnRequest => ({ lines: [{ sku: "jacket", qty: 1 }], reason: "changed_mind", requestedOn: "2026-03-10", isMember: false, ...p });

describe("refund reference", () => {
  it("accepts day 30 and rejects day 31", () => {
    expect(computeRefund(order, req({ requestedOn: "2026-03-31" })).eligible).toBe(true);
    expect(computeRefund(order, req({ requestedOn: "2026-04-01" })).reason).toBe("window_expired");
  });
  it("gives members 60 days", () => {
    expect(computeRefund(order, req({ requestedOn: "2026-04-30", isMember: true })).eligible).toBe(true);
  });
  it("charges no restocking fee to members", () => {
    expect(computeRefund(order, req({ isMember: true })).restockingFeeCents).toBe(0);
  });
  it("rounds the discount share half up", () => {
    // 2401 * 20000 / 24000 = 2000.83 -> 2001
    expect(computeRefund(order, req({})).itemsRefundCents).toBe(17999);
  });
  it("does not refund shipping for changed_mind", () => {
    expect(computeRefund(order, req({})).shippingRefundCents).toBe(0);
  });
  it("accepts a defective final-sale item", () => {
    expect(computeRefund(order, req({ lines: [{ sku: "clearance", qty: 1 }], reason: "defective" })).eligible).toBe(true);
  });
  it("throws when returning more than bought", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "socks", qty: 3 }] }))).toThrow(RangeError);
  });
});
