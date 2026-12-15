import { describe, expect, it } from "vitest";
import { computeRefund } from "../../src/refund";
import type { Order, ReturnRequest } from "../../src/refund";

const order: Order = {
  id: "ord-1",
  deliveredOn: "2026-03-01",
  lines: [
    { sku: "JACKET", unitPriceCents: 20000, qty: 1 },
    { sku: "SOCKS", unitPriceCents: 1500, qty: 2 },
  ],
  orderDiscountCents: 2300,
  shippingPaidCents: 899,
};

function req(overrides: Partial<ReturnRequest> = {}): ReturnRequest {
  return {
    lines: [{ sku: "JACKET", qty: 1 }],
    reason: "changed_mind",
    requestedOn: "2026-03-31",
    isMember: false,
    ...overrides,
  };
}

const ZERO = {
  itemsRefundCents: 0,
  restockingFeeCents: 0,
  shippingRefundCents: 0,
  totalCents: 0,
};

describe("spec example", () => {
  it("non-member returns jacket for changed_mind on day 30", () => {
    expect(computeRefund(order, req())).toEqual({
      eligible: true,
      itemsRefundCents: 18000,
      restockingFeeCents: 1800,
      shippingRefundCents: 0,
      totalCents: 16200,
    });
  });

  it("same request on day 31 is window_expired", () => {
    expect(computeRefund(order, req({ requestedOn: "2026-04-01" }))).toEqual({
      eligible: false,
      reason: "window_expired",
      ...ZERO,
    });
  });
});

describe("R1 return window", () => {
  it("accepts a request on the delivery day (day 0)", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-03-01" }));
    expect(r.eligible).toBe(true);
  });

  it("default window: day 30 is accepted", () => {
    expect(computeRefund(order, req({ requestedOn: "2026-03-31" })).eligible).toBe(true);
  });

  it("default window: day 31 is rejected", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
  });

  it("member window: day 31 is accepted", () => {
    const r = computeRefund(order, req({ isMember: true, requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(true);
  });

  it("member window: day 60 is accepted", () => {
    const r = computeRefund(order, req({ isMember: true, requestedOn: "2026-04-30" }));
    expect(r.eligible).toBe(true);
  });

  it("member window: day 61 is rejected", () => {
    const r = computeRefund(order, req({ isMember: true, requestedOn: "2026-05-01" }));
    expect(r).toEqual({ eligible: false, reason: "window_expired", ...ZERO });
  });

  it("non-member does not get the 60 day window (day 60 rejected)", () => {
    const r = computeRefund(order, req({ isMember: false, requestedOn: "2026-04-30" }));
    expect(r.reason).toBe("window_expired");
  });

  it("defective: day 31 is accepted for a non-member", () => {
    const r = computeRefund(order, req({ reason: "defective", requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(true);
  });

  it("defective: day 90 is accepted for a non-member", () => {
    const r = computeRefund(order, req({ reason: "defective", requestedOn: "2026-05-30" }));
    expect(r.eligible).toBe(true);
  });

  it("defective: day 91 is rejected for a non-member", () => {
    const r = computeRefund(order, req({ reason: "defective", requestedOn: "2026-05-31" }));
    expect(r).toEqual({ eligible: false, reason: "window_expired", ...ZERO });
  });

  it("defective: day 91 is rejected for a member", () => {
    const r = computeRefund(order, req({ reason: "defective", isMember: true, requestedOn: "2026-05-31" }));
    expect(r.reason).toBe("window_expired");
  });

  it("wrong_item: day 90 is accepted for a member", () => {
    const r = computeRefund(order, req({ reason: "wrong_item", isMember: true, requestedOn: "2026-05-30" }));
    expect(r.eligible).toBe(true);
  });

  it("wrong_item: day 90 is accepted for a non-member", () => {
    const r = computeRefund(order, req({ reason: "wrong_item", requestedOn: "2026-05-30" }));
    expect(r.eligible).toBe(true);
  });

  it("wrong_item: day 91 is rejected", () => {
    const r = computeRefund(order, req({ reason: "wrong_item", requestedOn: "2026-05-31" }));
    expect(r.reason).toBe("window_expired");
  });

  it("counts calendar days across a leap-year February", () => {
    const o: Order = { ...order, deliveredOn: "2028-02-01" };
    // 2028 is a leap year: 2028-03-02 is day 30, 2028-03-03 is day 31.
    expect(computeRefund(o, req({ requestedOn: "2028-03-02" })).eligible).toBe(true);
    expect(computeRefund(o, req({ requestedOn: "2028-03-03" })).reason).toBe("window_expired");
  });
});

describe("R2 final sale", () => {
  const finalOrder: Order = {
    ...order,
    lines: [
      { sku: "JACKET", unitPriceCents: 20000, qty: 1, finalSale: true },
      { sku: "SOCKS", unitPriceCents: 1500, qty: 2 },
    ],
  };

  it("rejects a final sale line returned for changed_mind", () => {
    expect(computeRefund(finalOrder, req())).toEqual({
      eligible: false,
      reason: "final_sale",
      ...ZERO,
    });
  });

  it("rejects when only one of several requested lines is final sale", () => {
    const r = computeRefund(
      finalOrder,
      req({
        lines: [
          { sku: "SOCKS", qty: 1 },
          { sku: "JACKET", qty: 1 },
        ],
      }),
    );
    expect(r.reason).toBe("final_sale");
    expect(r.totalCents).toBe(0);
  });

  it("accepts a final sale line returned as defective", () => {
    // gross 20000, share 2300*20000/23000 = 2000, items 18000, no fee, shipping 899
    expect(computeRefund(finalOrder, req({ reason: "defective" }))).toEqual({
      eligible: true,
      itemsRefundCents: 18000,
      restockingFeeCents: 0,
      shippingRefundCents: 899,
      totalCents: 18899,
    });
  });

  it("accepts a final sale line returned as wrong_item", () => {
    const r = computeRefund(finalOrder, req({ reason: "wrong_item" }));
    expect(r.eligible).toBe(true);
    expect(r.totalCents).toBe(18899);
  });

  it("does not block when the final sale line is not part of the request", () => {
    // socks x1: gross 1500, share 2300*1500/23000 = 150, items 1350, fee 135, total 1215
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 1350,
      restockingFeeCents: 135,
      shippingRefundCents: 0,
      totalCents: 1215,
    });
  });

  it("window_expired wins over final_sale when both fail", () => {
    const r = computeRefund(finalOrder, req({ requestedOn: "2026-04-01" }));
    expect(r.reason).toBe("window_expired");
  });

  it("final sale is checked for members too", () => {
    const r = computeRefund(finalOrder, req({ isMember: true }));
    expect(r.reason).toBe("final_sale");
  });
});

describe("R3 invalid requests throw", () => {
  it("throws an Error for a SKU that is not in the order", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "HAT", qty: 1 }] }))).toThrow(Error);
  });

  it("throws RangeError when requesting more units than were bought", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 3 }] }))).toThrow(RangeError);
  });

  it("throws RangeError when requesting more than one unit of a single-unit line", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "JACKET", qty: 2 }] }))).toThrow(RangeError);
  });

  it("throws RangeError for quantity 0", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "JACKET", qty: 0 }] }))).toThrow(RangeError);
  });

  it("throws RangeError for a negative quantity", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "JACKET", qty: -1 }] }))).toThrow(RangeError);
  });

  it("the unknown SKU error is not a RangeError", () => {
    let caught: unknown;
    try {
      computeRefund(order, req({ lines: [{ sku: "HAT", qty: 1 }] }));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(RangeError);
  });
});

describe("R4 discount proration", () => {
  it("prorates the discount by value for a partial quantity", () => {
    // socks x1: 1500 gross, share 2300*1500/23000 = 150, items 1350
    const r = computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("returning every line refunds the whole discount share", () => {
    // gross 23000, share 2300, items 20700
    const r = computeRefund(
      order,
      req({
        isMember: true,
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
  });

  it("sums several requested lines into one returned gross", () => {
    // non-member changed_mind: items 20700, fee 2070, total 18630
    const r = computeRefund(
      order,
      req({
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
      }),
    );
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 20700,
      restockingFeeCents: 2070,
      shippingRefundCents: 0,
      totalCents: 18630,
    });
  });

  it("with no order discount the items refund equals the returned gross", () => {
    const o: Order = { ...order, orderDiscountCents: 0 };
    const r = computeRefund(o, req({ isMember: true }));
    expect(r.itemsRefundCents).toBe(20000);
  });

  it("rounds an exact half of a cent in the discount share up", () => {
    // lines 1000 + 1000, discount 1: share for 1000 = 1*1000/2000 = 0.5 -> 1, items 999
    const o: Order = {
      id: "ord-half",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 1000, qty: 1 },
      ],
      orderDiscountCents: 1,
      shippingPaidCents: 0,
    };
    const r = computeRefund(o, req({ lines: [{ sku: "A", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(999);
  });

  it("rounds a discount share below half a cent down", () => {
    // lines 1000 + 2000, discount 1: share for 1000 = 1000/3000 = 0.333 -> 0, items 1000
    const o: Order = {
      id: "ord-down",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 1,
      shippingPaidCents: 0,
    };
    const r = computeRefund(o, req({ lines: [{ sku: "A", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(1000);
  });

  it("rounds a discount share above half a cent up", () => {
    // lines 1000 + 2000, discount 2: share for 1000 = 2000/3000 = 0.667 -> 1, items 999
    const o: Order = {
      id: "ord-up",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 2,
      shippingPaidCents: 0,
    };
    const r = computeRefund(o, req({ lines: [{ sku: "A", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(999);
  });
});

describe("R5 restocking fee", () => {
  const single: Order = {
    id: "ord-fee",
    deliveredOn: "2026-03-01",
    lines: [{ sku: "X", unitPriceCents: 995, qty: 1 }],
    orderDiscountCents: 0,
    shippingPaidCents: 0,
  };

  it("charges 10% of the items refund for a non-member changed_mind", () => {
    const r = computeRefund(order, req());
    expect(r.restockingFeeCents).toBe(1800);
  });

  it("is computed on the items refund after the discount, not on the gross", () => {
    // items 18000 (not 20000), so fee 1800 (not 2000)
    const r = computeRefund(order, req());
    expect(r.restockingFeeCents).not.toBe(2000);
    expect(r.restockingFeeCents).toBe(1800);
  });

  it("rounds an exact half of a cent up (99.5 -> 100)", () => {
    const r = computeRefund(single, req({ lines: [{ sku: "X", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(995);
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(895);
  });

  it("rounds below half a cent down (99.4 -> 99)", () => {
    const o: Order = { ...single, lines: [{ sku: "X", unitPriceCents: 994, qty: 1 }] };
    const r = computeRefund(o, req({ lines: [{ sku: "X", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(99);
    expect(r.totalCents).toBe(895);
  });

  it("rounds above half a cent up (99.9 -> 100)", () => {
    const o: Order = { ...single, lines: [{ sku: "X", unitPriceCents: 999, qty: 1 }] };
    const r = computeRefund(o, req({ lines: [{ sku: "X", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(899);
  });

  it("is 0 for a member with changed_mind", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
    expect(r.totalCents).toBe(18000);
  });

  it("is 0 for a non-member with defective", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("is 0 for a non-member with wrong_item", () => {
    const r = computeRefund(order, req({ reason: "wrong_item" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("is 0 for a member with defective", () => {
    const r = computeRefund(order, req({ reason: "defective", isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
  });
});

describe("R6 shipping", () => {
  it("refunds shipping in full for defective", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds shipping in full for wrong_item", () => {
    const r = computeRefund(order, req({ reason: "wrong_item" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds full shipping even for a partial return of a fault reason", () => {
    const r = computeRefund(order, req({ reason: "defective", lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds no shipping for changed_mind (non-member)", () => {
    const r = computeRefund(order, req());
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds no shipping for changed_mind (member)", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds 0 shipping for a fault reason when none was paid", () => {
    const o: Order = { ...order, shippingPaidCents: 0 };
    const r = computeRefund(o, req({ reason: "defective" }));
    expect(r.shippingRefundCents).toBe(0);
  });
});

describe("R7 total", () => {
  it("defective jacket: items 18000 - fee 0 + shipping 899 = 18899", () => {
    expect(computeRefund(order, req({ reason: "defective" }))).toEqual({
      eligible: true,
      itemsRefundCents: 18000,
      restockingFeeCents: 0,
      shippingRefundCents: 899,
      totalCents: 18899,
    });
  });

  it("wrong_item socks x1: items 1350 + shipping 899 = 2249", () => {
    const r = computeRefund(order, req({ reason: "wrong_item", lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r).toEqual({
      eligible: true,
      itemsRefundCents: 1350,
      restockingFeeCents: 0,
      shippingRefundCents: 899,
      totalCents: 2249,
    });
  });

  it("eligible result has no reason", () => {
    const r = computeRefund(order, req());
    expect(r.reason).toBeUndefined();
  });

  it("rejected results have every amount equal to 0", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-06-01", reason: "defective" }));
    expect(r).toEqual({ eligible: false, reason: "window_expired", ...ZERO });
  });
});
