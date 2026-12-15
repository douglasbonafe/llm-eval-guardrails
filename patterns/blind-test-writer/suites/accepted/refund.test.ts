import { describe, it, expect } from "vitest";
import { computeRefund } from "../../src/refund";
import type { Order, ReturnRequest } from "../../src/refund";

const order: Order = {
  id: "o1",
  deliveredOn: "2026-03-01",
  lines: [
    { sku: "jacket", unitPriceCents: 20000, qty: 1 },
    { sku: "socks", unitPriceCents: 1500, qty: 2 },
  ],
  orderDiscountCents: 2300,
  shippingPaidCents: 899,
};

function req(overrides: Partial<ReturnRequest> = {}): ReturnRequest {
  return {
    lines: [{ sku: "jacket", qty: 1 }],
    reason: "changed_mind",
    requestedOn: "2026-03-31",
    isMember: false,
    ...overrides,
  };
}

function simpleOrder(
  lines: Order["lines"],
  orderDiscountCents = 0,
  shippingPaidCents = 0,
): Order {
  return {
    id: "o-simple",
    deliveredOn: "2026-03-01",
    lines,
    orderDiscountCents,
    shippingPaidCents,
  };
}

const expired = {
  eligible: false,
  reason: "window_expired",
  itemsRefundCents: 0,
  restockingFeeCents: 0,
  shippingRefundCents: 0,
  totalCents: 0,
};

const finalSale = {
  eligible: false,
  reason: "final_sale",
  itemsRefundCents: 0,
  restockingFeeCents: 0,
  shippingRefundCents: 0,
  totalCents: 0,
};

describe("R1 return window", () => {
  it("accepts a request on the delivery day (day 0)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-03-01" }));
    expect(r.eligible).toBe(true);
  });

  it("accepts day 30 for a non-member changed_mind return (inclusive limit)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-03-31" }));
    expect(r.eligible).toBe(true);
  });

  it("rejects day 31 for a non-member changed_mind return", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-01" }));
    expect(r).toEqual(expired);
  });

  it("accepts day 31 for a member (window is 60 days)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-01", isMember: true }));
    expect(r.eligible).toBe(true);
  });

  it("accepts day 60 for a member (inclusive limit)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-30", isMember: true }));
    expect(r.eligible).toBe(true);
  });

  it("rejects day 61 for a member", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-05-01", isMember: true }));
    expect(r).toEqual(expired);
  });

  it("accepts day 31 for a non-member when the reason is defective (window is 90 days)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-01", reason: "defective" }));
    expect(r.eligible).toBe(true);
  });

  it("accepts day 90 for a non-member with reason defective (inclusive limit)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-05-30", reason: "defective" }));
    expect(r.eligible).toBe(true);
  });

  it("rejects day 91 for a non-member with reason defective", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-05-31", reason: "defective" }));
    expect(r).toEqual(expired);
  });

  it("accepts day 90 for a non-member with reason wrong_item", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-05-30", reason: "wrong_item" }));
    expect(r.eligible).toBe(true);
  });

  it("rejects day 91 for a non-member with reason wrong_item", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-05-31", reason: "wrong_item" }));
    expect(r).toEqual(expired);
  });

  it("accepts day 90 for a member with reason defective (90 days, member or not)", () => {
    const r = computeRefund(
      order,
      req({ requestedOn: "2026-05-30", reason: "defective", isMember: true }),
    );
    expect(r.eligible).toBe(true);
  });

  it("rejects day 91 for a member with reason defective", () => {
    const r = computeRefund(
      order,
      req({ requestedOn: "2026-05-31", reason: "defective", isMember: true }),
    );
    expect(r).toEqual(expired);
  });

  it("counts calendar days across a February month end (day 30 accepted)", () => {
    const o = { ...order, deliveredOn: "2026-02-20" };
    const r = computeRefund(o, req({ requestedOn: "2026-03-22" }));
    expect(r.eligible).toBe(true);
  });

  it("counts calendar days across a February month end (day 31 rejected)", () => {
    const o = { ...order, deliveredOn: "2026-02-20" };
    const r = computeRefund(o, req({ requestedOn: "2026-03-23" }));
    expect(r).toEqual(expired);
  });

  it("counts calendar days across a year boundary (day 30 accepted)", () => {
    const o = { ...order, deliveredOn: "2025-12-15" };
    const r = computeRefund(o, req({ requestedOn: "2026-01-14" }));
    expect(r.eligible).toBe(true);
  });

  it("counts calendar days across a year boundary (day 31 rejected)", () => {
    const o = { ...order, deliveredOn: "2025-12-15" };
    const r = computeRefund(o, req({ requestedOn: "2026-01-15" }));
    expect(r).toEqual(expired);
  });
});

describe("R2 final sale", () => {
  const fsOrder: Order = {
    id: "o-fs",
    deliveredOn: "2026-03-01",
    lines: [
      { sku: "coat", unitPriceCents: 10000, qty: 1, finalSale: true },
      { sku: "hat", unitPriceCents: 2000, qty: 1 },
    ],
    orderDiscountCents: 0,
    shippingPaidCents: 500,
  };

  it("rejects a changed_mind return of a final-sale line", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "coat", qty: 1 }], requestedOn: "2026-03-10" }),
    );
    expect(r).toEqual(finalSale);
  });

  it("rejects a changed_mind return when only one of several requested lines is final sale", () => {
    const r = computeRefund(
      fsOrder,
      req({
        lines: [
          { sku: "hat", qty: 1 },
          { sku: "coat", qty: 1 },
        ],
        requestedOn: "2026-03-10",
      }),
    );
    expect(r).toEqual(finalSale);
  });

  it("rejects a changed_mind return of a final-sale line for a member", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "coat", qty: 1 }], requestedOn: "2026-03-10", isMember: true }),
    );
    expect(r).toEqual(finalSale);
  });

  it("accepts a defective return of a final-sale line", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "coat", qty: 1 }], reason: "defective", requestedOn: "2026-03-10" }),
    );
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 10000,
      restockingFeeCents: 0,
      shippingRefundCents: 500,
      totalCents: 10500,
    });
  });

  it("accepts a wrong_item return of a final-sale line", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "coat", qty: 1 }], reason: "wrong_item", requestedOn: "2026-03-10" }),
    );
    expect(r.eligible).toBe(true);
    expect(r.totalCents).toBe(10500);
  });

  it("accepts a changed_mind return of a non-final-sale line in an order that has a final-sale line", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "hat", qty: 1 }], requestedOn: "2026-03-10" }),
    );
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 2000,
      restockingFeeCents: 200,
      shippingRefundCents: 0,
      totalCents: 1800,
    });
  });

  it("reports window_expired when both the window and final sale rules fail", () => {
    const r = computeRefund(
      fsOrder,
      req({ lines: [{ sku: "coat", qty: 1 }], requestedOn: "2026-04-01" }),
    );
    expect(r).toEqual(expired);
  });
});

describe("R3 invalid requests", () => {
  it("throws an Error when a SKU is not in the order", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "scarf", qty: 1 }] }))).toThrow(Error);
  });

  it("throws a RangeError when requesting more units than were bought", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "socks", qty: 3 }] }))).toThrow(
      RangeError,
    );
  });

  it("throws a RangeError when requesting more jackets than were bought", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "jacket", qty: 2 }] }))).toThrow(
      RangeError,
    );
  });

  it("throws a RangeError when the quantity is 0", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "jacket", qty: 0 }] }))).toThrow(
      RangeError,
    );
  });

  it("throws a RangeError when the quantity is negative", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "jacket", qty: -1 }] }))).toThrow(
      RangeError,
    );
  });

  it("accepts a quantity equal to the number of units bought", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "socks", qty: 2 }] }));
    expect(r.eligible).toBe(true);
  });
});

describe("R4 discount proration", () => {
  it("prorates the discount for the jacket (spec example)", () => {
    const r = computeRefund(order, req());
    expect(r.itemsRefundCents).toBe(18000);
  });

  it("prorates the discount over a line with quantity 2 (socks x2)", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "socks", qty: 2 }] }));
    expect(r.itemsRefundCents).toBe(2700);
  });

  it("prorates the discount over a partial quantity (socks x1)", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "socks", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("returning the whole order refunds gross minus the full discount", () => {
    const r = computeRefund(
      order,
      req({
        lines: [
          { sku: "jacket", qty: 1 },
          { sku: "socks", qty: 2 },
        ],
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
  });

  it("rounds a half-cent discount share up", () => {
    const o = simpleOrder(
      [
        { sku: "a", unitPriceCents: 1000, qty: 1 },
        { sku: "b", unitPriceCents: 1000, qty: 1 },
      ],
      1,
    );
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }], reason: "defective" }));
    expect(r.itemsRefundCents).toBe(999);
  });

  it("rounds another half-cent discount share (2.5) up to 3", () => {
    const o = simpleOrder(
      [
        { sku: "a", unitPriceCents: 1000, qty: 1 },
        { sku: "b", unitPriceCents: 1000, qty: 1 },
      ],
      5,
    );
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }], reason: "defective" }));
    expect(r.itemsRefundCents).toBe(997);
  });

  it("rounds a discount share below half a cent down", () => {
    const o = simpleOrder(
      [
        { sku: "a", unitPriceCents: 1000, qty: 1 },
        { sku: "b", unitPriceCents: 2000, qty: 1 },
      ],
      1,
    );
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }], reason: "defective" }));
    expect(r.itemsRefundCents).toBe(1000);
  });

  it("rounds a discount share above half a cent up", () => {
    const o = simpleOrder(
      [
        { sku: "a", unitPriceCents: 1000, qty: 1 },
        { sku: "b", unitPriceCents: 2000, qty: 1 },
      ],
      1,
    );
    const r = computeRefund(o, req({ lines: [{ sku: "b", qty: 1 }], reason: "defective" }));
    expect(r.itemsRefundCents).toBe(1999);
  });

  it("refunds the full gross when the order has no discount", () => {
    const o = simpleOrder([{ sku: "a", unitPriceCents: 1234, qty: 2 }], 0);
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 2 }], reason: "defective" }));
    expect(r.itemsRefundCents).toBe(2468);
  });
});

describe("R5 restocking fee", () => {
  it("charges 10% for a non-member changed_mind return (spec example)", () => {
    const r = computeRefund(order, req());
    expect(r.restockingFeeCents).toBe(1800);
  });

  it("charges no fee for a member changed_mind return", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("charges no fee for a non-member defective return", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("charges no fee for a non-member wrong_item return", () => {
    const r = computeRefund(order, req({ reason: "wrong_item" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("charges no fee for a member defective return", () => {
    const r = computeRefund(order, req({ reason: "defective", isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("rounds a half-cent fee up (100.5 becomes 101)", () => {
    const o = simpleOrder([{ sku: "a", unitPriceCents: 1005, qty: 1 }]);
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(1005);
    expect(r.restockingFeeCents).toBe(101);
    expect(r.totalCents).toBe(904);
  });

  it("rounds a fee below half a cent down (100.4 becomes 100)", () => {
    const o = simpleOrder([{ sku: "a", unitPriceCents: 1004, qty: 1 }]);
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(904);
  });

  it("rounds a fee above half a cent up (100.6 becomes 101)", () => {
    const o = simpleOrder([{ sku: "a", unitPriceCents: 1006, qty: 1 }]);
    const r = computeRefund(o, req({ lines: [{ sku: "a", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(101);
    expect(r.totalCents).toBe(905);
  });

  it("computes the fee on the refund after the discount, not on the gross", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "socks", qty: 2 }] }));
    expect(r.restockingFeeCents).toBe(270);
  });
});

describe("R6 shipping", () => {
  it("refunds no shipping for changed_mind", () => {
    const r = computeRefund(order, req());
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds no shipping for a member changed_mind return", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds shipping in full for defective", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds shipping in full for wrong_item", () => {
    const r = computeRefund(order, req({ reason: "wrong_item" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds shipping in full even when only part of the order is returned", () => {
    const r = computeRefund(
      order,
      req({ lines: [{ sku: "socks", qty: 1 }], reason: "defective" }),
    );
    expect(r.shippingRefundCents).toBe(899);
  });
});

describe("R7 total", () => {
  it("matches the spec example for a non-member changed_mind return on day 30", () => {
    const r = computeRefund(order, req());
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 18000,
      restockingFeeCents: 1800,
      shippingRefundCents: 0,
      totalCents: 16200,
    });
  });

  it("has no reason on an eligible result", () => {
    const r = computeRefund(order, req());
    expect(r.reason).toBeUndefined();
  });

  it("totals items minus fee for socks x2 changed_mind non-member", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "socks", qty: 2 }] }));
    expect(r.totalCents).toBe(2430);
  });

  it("totals items minus fee for the whole order changed_mind non-member", () => {
    const r = computeRefund(
      order,
      req({
        lines: [
          { sku: "jacket", qty: 1 },
          { sku: "socks", qty: 2 },
        ],
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
    expect(r.restockingFeeCents).toBe(2070);
    expect(r.totalCents).toBe(18630);
  });

  it("totals items with no fee and no shipping for a member changed_mind return", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.totalCents).toBe(18000);
  });

  it("totals items plus shipping for a non-member defective return", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.totalCents).toBe(18899);
  });

  it("totals items plus shipping for a member wrong_item return", () => {
    const r = computeRefund(order, req({ reason: "wrong_item", isMember: true }));
    expect(r.totalCents).toBe(18899);
  });

  it("totals a partial defective return with proration and full shipping", () => {
    const r = computeRefund(
      order,
      req({ lines: [{ sku: "socks", qty: 1 }], reason: "defective" }),
    );
    expect(r.totalCents).toBe(2249);
  });

  it("returns zero amounts and the window_expired reason after the window", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
    expect(r.totalCents).toBe(0);
  });
});
