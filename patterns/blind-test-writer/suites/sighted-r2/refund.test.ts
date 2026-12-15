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

function expectExpired(r: ReturnType<typeof computeRefund>) {
  expect(r).toEqual({
    eligible: false,
    reason: "window_expired",
    itemsRefundCents: 0,
    restockingFeeCents: 0,
    shippingRefundCents: 0,
    totalCents: 0,
  });
}

describe("worked example", () => {
  it("non-member returns the jacket for changed_mind on day 30", () => {
    expect(computeRefund(order, req())).toEqual({
      eligible: true,
      itemsRefundCents: 18000,
      restockingFeeCents: 1800,
      shippingRefundCents: 0,
      totalCents: 16200,
    });
  });

  it("the same request on day 31 is window_expired", () => {
    expectExpired(computeRefund(order, req({ requestedOn: "2026-04-01" })));
  });
});

describe("R1 return window", () => {
  it("a request on the delivery day (day 0) is accepted", () => {
    const r = computeRefund(order, req({ requestedOn: "2026-03-01" }));
    expect(r.eligible).toBe(true);
    expect(r.itemsRefundCents).toBe(18000);
  });

  it("default window: day 30 is accepted", () => {
    expect(computeRefund(order, req({ requestedOn: "2026-03-31" })).eligible).toBe(true);
  });

  it("default window: day 31 is rejected", () => {
    expectExpired(computeRefund(order, req({ requestedOn: "2026-04-01" })));
  });

  it("member window: day 31 is accepted", () => {
    expect(computeRefund(order, req({ isMember: true, requestedOn: "2026-04-01" })).eligible).toBe(true);
  });

  it("member window: day 60 is accepted", () => {
    expect(computeRefund(order, req({ isMember: true, requestedOn: "2026-04-30" })).eligible).toBe(true);
  });

  it("member window: day 61 is rejected", () => {
    expectExpired(computeRefund(order, req({ isMember: true, requestedOn: "2026-05-01" })));
  });

  it("non-member defective: day 31 is accepted (90 day window)", () => {
    expect(computeRefund(order, req({ reason: "defective", requestedOn: "2026-04-01" })).eligible).toBe(true);
  });

  it("non-member defective: day 90 is accepted", () => {
    expect(computeRefund(order, req({ reason: "defective", requestedOn: "2026-05-30" })).eligible).toBe(true);
  });

  it("non-member defective: day 91 is rejected", () => {
    expectExpired(computeRefund(order, req({ reason: "defective", requestedOn: "2026-05-31" })));
  });

  it("non-member wrong_item: day 90 is accepted", () => {
    expect(computeRefund(order, req({ reason: "wrong_item", requestedOn: "2026-05-30" })).eligible).toBe(true);
  });

  it("non-member wrong_item: day 91 is rejected", () => {
    expectExpired(computeRefund(order, req({ reason: "wrong_item", requestedOn: "2026-05-31" })));
  });

  it("member defective: day 90 is accepted", () => {
    expect(
      computeRefund(order, req({ isMember: true, reason: "defective", requestedOn: "2026-05-30" })).eligible,
    ).toBe(true);
  });

  it("member defective: day 91 is rejected", () => {
    expectExpired(computeRefund(order, req({ isMember: true, reason: "defective", requestedOn: "2026-05-31" })));
  });

  it("member wrong_item: day 91 is rejected", () => {
    expectExpired(computeRefund(order, req({ isMember: true, reason: "wrong_item", requestedOn: "2026-05-31" })));
  });
});

describe("R2 final sale", () => {
  const finalOrder: Order = {
    ...order,
    lines: [
      { sku: "JACKET", unitPriceCents: 20000, qty: 1 },
      { sku: "SOCKS", unitPriceCents: 1500, qty: 2, finalSale: true },
    ],
  };

  it("changed_mind on a final sale line is rejected with final_sale", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r).toEqual({
      eligible: false,
      reason: "final_sale",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("one final sale line among several requested lines rejects the whole request", () => {
    const r = computeRefund(
      finalOrder,
      req({
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 1 },
        ],
      }),
    );
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("final_sale");
    expect(r.totalCents).toBe(0);
  });

  it("defective on a final sale line is accepted", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }], reason: "defective" }));
    expect(r.eligible).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("wrong_item on a final sale line is accepted", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }], reason: "wrong_item" }));
    expect(r.eligible).toBe(true);
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("a final sale line that is not requested does not block the return", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "JACKET", qty: 1 }] }));
    expect(r.eligible).toBe(true);
    expect(r.totalCents).toBe(16200);
  });

  it("when both window and final sale fail, window_expired wins", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }], requestedOn: "2026-04-01" }));
    expectExpired(r);
  });
});

describe("R3 invalid requests throw", () => {
  it("unknown SKU throws an Error", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "HAT", qty: 1 }] }))).toThrow(Error);
  });

  it("quantity 0 throws a RangeError", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "JACKET", qty: 0 }] }))).toThrow(RangeError);
  });

  it("negative quantity throws a RangeError", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "JACKET", qty: -1 }] }))).toThrow(RangeError);
  });

  it("returning more units than were bought throws a RangeError", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 3 }] }))).toThrow(RangeError);
  });

  it("returning exactly the units bought does not throw", () => {
    expect(() => computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 2 }] }))).not.toThrow();
  });
});

describe("R4 discount proration", () => {
  it("shares the discount by value for a single returned unit", () => {
    // 2300 * 1500 / 23000 = 150
    const r = computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("uses qty when computing returned gross", () => {
    // returnedGross 3000, share 300
    const r = computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 2 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(2700);
  });

  it("sums several returned lines", () => {
    // returnedGross 23000, share 2300
    const r = computeRefund(
      order,
      req({
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
        isMember: true,
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
  });

  it("rounds a discount share of exactly .5 up", () => {
    const halfOrder: Order = {
      id: "ord-half",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 1000, qty: 1 },
      ],
      orderDiscountCents: 5,
      shippingPaidCents: 0,
    };
    // 5 * 1000 / 2000 = 2.5 -> 3
    const r = computeRefund(halfOrder, req({ lines: [{ sku: "A", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(997);
  });

  it("rounds a discount share below .5 down", () => {
    const thirds: Order = {
      id: "ord-thirds",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 10,
      shippingPaidCents: 0,
    };
    // 10 * 1000 / 3000 = 3.33 -> 3
    const r = computeRefund(thirds, req({ lines: [{ sku: "A", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(997);
  });

  it("rounds a discount share above .5 up", () => {
    const thirds: Order = {
      id: "ord-thirds",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 10,
      shippingPaidCents: 0,
    };
    // 10 * 2000 / 3000 = 6.67 -> 7
    const r = computeRefund(thirds, req({ lines: [{ sku: "B", qty: 1 }], isMember: true }));
    expect(r.itemsRefundCents).toBe(1993);
  });

  it("a zero order discount leaves the items refund at the gross value", () => {
    const noDiscount: Order = { ...order, orderDiscountCents: 0 };
    const r = computeRefund(noDiscount, req({ isMember: true }));
    expect(r.itemsRefundCents).toBe(20000);
  });
});

describe("R5 restocking fee", () => {
  it("is 10% of the items refund for a non-member changed_mind", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    // items 1350 -> fee 135
    expect(r.restockingFeeCents).toBe(135);
    expect(r.totalCents).toBe(1215);
  });

  it("is 0 for a member with changed_mind", () => {
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
    expect(r.totalCents).toBe(18000);
  });

  it("is 0 for defective, even for a non-member", () => {
    const r = computeRefund(order, req({ reason: "defective" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("is 0 for wrong_item, even for a non-member", () => {
    const r = computeRefund(order, req({ reason: "wrong_item" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("rounds a fee of exactly .5 cent up", () => {
    const single: Order = {
      id: "ord-single",
      deliveredOn: "2026-03-01",
      lines: [{ sku: "X", unitPriceCents: 1005, qty: 1 }],
      orderDiscountCents: 0,
      shippingPaidCents: 0,
    };
    // 10% of 1005 = 100.5 -> 101
    const r = computeRefund(single, req({ lines: [{ sku: "X", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(101);
    expect(r.totalCents).toBe(904);
  });

  it("rounds a fee below .5 cent down", () => {
    const single: Order = {
      id: "ord-single",
      deliveredOn: "2026-03-01",
      lines: [{ sku: "X", unitPriceCents: 1004, qty: 1 }],
      orderDiscountCents: 0,
      shippingPaidCents: 0,
    };
    // 10% of 1004 = 100.4 -> 100
    const r = computeRefund(single, req({ lines: [{ sku: "X", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(904);
  });
});

describe("R6 shipping", () => {
  it("refunds shipping in full for defective", () => {
    expect(computeRefund(order, req({ reason: "defective" })).shippingRefundCents).toBe(899);
  });

  it("refunds shipping in full for wrong_item", () => {
    expect(computeRefund(order, req({ reason: "wrong_item" })).shippingRefundCents).toBe(899);
  });

  it("refunds no shipping for changed_mind (non-member)", () => {
    expect(computeRefund(order, req()).shippingRefundCents).toBe(0);
  });

  it("refunds no shipping for changed_mind (member)", () => {
    expect(computeRefund(order, req({ isMember: true })).shippingRefundCents).toBe(0);
  });

  it("refunds the full shipping even when only part of the order is returned", () => {
    const r = computeRefund(order, req({ lines: [{ sku: "SOCKS", qty: 1 }], reason: "defective" }));
    expect(r.shippingRefundCents).toBe(899);
  });
});

describe("R7 total", () => {
  it("defective total is items plus shipping with no fee", () => {
    // 18000 - 0 + 899
    expect(computeRefund(order, req({ reason: "defective" })).totalCents).toBe(18899);
  });

  it("wrong_item total for a full return is items plus shipping", () => {
    // items 20700 + 899
    const r = computeRefund(
      order,
      req({
        reason: "wrong_item",
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
      }),
    );
    expect(r.totalCents).toBe(21599);
  });

  it("changed_mind non-member full return subtracts the fee and adds no shipping", () => {
    // items 20700, fee 2070
    const r = computeRefund(
      order,
      req({
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
    expect(r.restockingFeeCents).toBe(2070);
    expect(r.shippingRefundCents).toBe(0);
    expect(r.totalCents).toBe(18630);
  });

  it("an eligible result has no reason", () => {
    expect(computeRefund(order, req()).reason).toBeUndefined();
  });

  it("an eligible result has eligible true", () => {
    expect(computeRefund(order, req()).eligible).toBe(true);
  });
});
