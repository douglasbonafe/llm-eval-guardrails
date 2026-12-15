import { describe, expect, it } from "vitest";
import { computeRefund } from "../../src/refund";
import type { Order, ReturnRequest } from "../../src/refund";

const baseOrder: Order = {
  id: "o1",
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

const zeroAmounts = {
  itemsRefundCents: 0,
  restockingFeeCents: 0,
  shippingRefundCents: 0,
  totalCents: 0,
};

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("spec example", () => {
  it("accepts the jacket return on day 30 and computes all amounts", () => {
    const r = computeRefund(baseOrder, req());
    expect(r.eligible).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(r.itemsRefundCents).toBe(18000);
    expect(r.restockingFeeCents).toBe(1800);
    expect(r.shippingRefundCents).toBe(0);
    expect(r.totalCents).toBe(16200);
  });

  it("rejects the same request on day 31 with window_expired", () => {
    const r = computeRefund(baseOrder, req({ requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
    expect(r).toMatchObject(zeroAmounts);
  });
});

describe("R1 return window", () => {
  it("accepts a request on the delivery day (day 0)", () => {
    const r = computeRefund(baseOrder, req({ requestedOn: "2026-03-01" }));
    expect(r.eligible).toBe(true);
  });

  it("default window: day 30 is accepted for a non-member changed_mind", () => {
    const r = computeRefund(baseOrder, req({ requestedOn: "2026-03-31" }));
    expect(r.eligible).toBe(true);
  });

  it("default window: day 31 is rejected for a non-member changed_mind", () => {
    const r = computeRefund(baseOrder, req({ requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
  });

  it("member window: day 31 is still accepted", () => {
    const r = computeRefund(baseOrder, req({ isMember: true, requestedOn: "2026-04-01" }));
    expect(r.eligible).toBe(true);
  });

  it("member window: day 60 is accepted", () => {
    const r = computeRefund(baseOrder, req({ isMember: true, requestedOn: "2026-04-30" }));
    expect(r.eligible).toBe(true);
  });

  it("member window: day 61 is rejected", () => {
    const r = computeRefund(baseOrder, req({ isMember: true, requestedOn: "2026-05-01" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
    expect(r).toMatchObject(zeroAmounts);
  });

  it("defective reason: non-member day 90 is accepted", () => {
    const r = computeRefund(baseOrder, req({ reason: "defective", requestedOn: "2026-05-30" }));
    expect(r.eligible).toBe(true);
  });

  it("defective reason: day 91 is rejected", () => {
    const r = computeRefund(baseOrder, req({ reason: "defective", requestedOn: "2026-05-31" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
    expect(r).toMatchObject(zeroAmounts);
  });

  it("wrong_item reason: day 90 is accepted for a non-member", () => {
    const r = computeRefund(baseOrder, req({ reason: "wrong_item", requestedOn: "2026-05-30" }));
    expect(r.eligible).toBe(true);
  });

  it("wrong_item reason: day 91 is rejected", () => {
    const r = computeRefund(baseOrder, req({ reason: "wrong_item", requestedOn: "2026-05-31" }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
  });

  it("defective reason: member day 90 is accepted", () => {
    const r = computeRefund(
      baseOrder,
      req({ reason: "defective", isMember: true, requestedOn: "2026-05-30" }),
    );
    expect(r.eligible).toBe(true);
  });

  it("defective reason: member day 91 is rejected", () => {
    const r = computeRefund(
      baseOrder,
      req({ reason: "defective", isMember: true, requestedOn: "2026-05-31" }),
    );
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
  });

  it("counts days across a month boundary in a non-leap February", () => {
    const order = { ...baseOrder, deliveredOn: "2026-02-28" };
    const ok = computeRefund(order, req({ requestedOn: "2026-03-30" }));
    const late = computeRefund(order, req({ requestedOn: "2026-03-31" }));
    expect(ok.eligible).toBe(true);
    expect(late.eligible).toBe(false);
    expect(late.reason).toBe("window_expired");
  });

  it("counts days across a leap-year February", () => {
    const order = { ...baseOrder, deliveredOn: "2028-02-28" };
    const ok = computeRefund(order, req({ requestedOn: "2028-03-29" }));
    const late = computeRefund(order, req({ requestedOn: "2028-03-30" }));
    expect(ok.eligible).toBe(true);
    expect(late.eligible).toBe(false);
    expect(late.reason).toBe("window_expired");
  });

  it("counts days across a year boundary", () => {
    const order = { ...baseOrder, deliveredOn: "2025-12-15" };
    const ok = computeRefund(order, req({ requestedOn: "2026-01-14" }));
    const late = computeRefund(order, req({ requestedOn: "2026-01-15" }));
    expect(ok.eligible).toBe(true);
    expect(late.eligible).toBe(false);
  });
});

describe("R2 final sale", () => {
  const finalOrder: Order = {
    ...baseOrder,
    lines: [
      { sku: "JACKET", unitPriceCents: 20000, qty: 1 },
      { sku: "SOCKS", unitPriceCents: 1500, qty: 2, finalSale: true },
    ],
  };

  it("rejects a changed_mind return of a final-sale line", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("final_sale");
    expect(r).toMatchObject(zeroAmounts);
  });

  it("rejects when only one of several requested lines is final sale", () => {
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
    expect(r).toMatchObject(zeroAmounts);
  });

  it("rejects a member changed_mind return of a final-sale line", () => {
    const r = computeRefund(
      finalOrder,
      req({ isMember: true, lines: [{ sku: "SOCKS", qty: 1 }] }),
    );
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("final_sale");
  });

  it("allows a final-sale line to be returned as defective", () => {
    const r = computeRefund(
      finalOrder,
      req({ reason: "defective", lines: [{ sku: "SOCKS", qty: 1 }] }),
    );
    expect(r.eligible).toBe(true);
    expect(r.reason).toBeUndefined();
    // 1500 - 2300*1500/23000 (150) = 1350, no fee, shipping 899
    expect(r.itemsRefundCents).toBe(1350);
    expect(r.restockingFeeCents).toBe(0);
    expect(r.shippingRefundCents).toBe(899);
    expect(r.totalCents).toBe(2249);
  });

  it("allows a final-sale line to be returned as wrong_item", () => {
    const r = computeRefund(
      finalOrder,
      req({ reason: "wrong_item", lines: [{ sku: "SOCKS", qty: 1 }] }),
    );
    expect(r.eligible).toBe(true);
    expect(r.totalCents).toBe(2249);
  });

  it("does not reject a changed_mind return when the final-sale line is not requested", () => {
    const r = computeRefund(finalOrder, req({ lines: [{ sku: "JACKET", qty: 1 }] }));
    expect(r.eligible).toBe(true);
    expect(r.totalCents).toBe(16200);
  });

  it("window_expired wins over final_sale when both fail", () => {
    const r = computeRefund(
      finalOrder,
      req({ lines: [{ sku: "SOCKS", qty: 1 }], requestedOn: "2026-04-01" }),
    );
    expect(r.eligible).toBe(false);
    expect(r.reason).toBe("window_expired");
    expect(r).toMatchObject(zeroAmounts);
  });
});

describe("R3 invalid requests throw", () => {
  it("throws an Error for a SKU not in the order", () => {
    const err = catchError(() => computeRefund(baseOrder, req({ lines: [{ sku: "HAT", qty: 1 }] })));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(RangeError);
  });

  it("throws a RangeError when requesting more units than were bought", () => {
    expect(() =>
      computeRefund(baseOrder, req({ lines: [{ sku: "SOCKS", qty: 3 }] })),
    ).toThrow(RangeError);
  });

  it("throws a RangeError when requesting more than one jacket", () => {
    expect(() =>
      computeRefund(baseOrder, req({ lines: [{ sku: "JACKET", qty: 2 }] })),
    ).toThrow(RangeError);
  });

  it("throws a RangeError for quantity 0", () => {
    expect(() =>
      computeRefund(baseOrder, req({ lines: [{ sku: "JACKET", qty: 0 }] })),
    ).toThrow(RangeError);
  });

  it("throws a RangeError for a negative quantity", () => {
    expect(() =>
      computeRefund(baseOrder, req({ lines: [{ sku: "JACKET", qty: -1 }] })),
    ).toThrow(RangeError);
  });

  it("accepts returning exactly the number of units bought", () => {
    const r = computeRefund(baseOrder, req({ lines: [{ sku: "SOCKS", qty: 2 }] }));
    expect(r.eligible).toBe(true);
  });
});

describe("R4 discount proration", () => {
  it("prorates the discount by value for a partial line quantity", () => {
    // returnedGross 1500, share = 2300*1500/23000 = 150
    const r = computeRefund(
      baseOrder,
      req({ isMember: true, lines: [{ sku: "SOCKS", qty: 1 }] }),
    );
    expect(r.itemsRefundCents).toBe(1350);
  });

  it("prorates across several returned lines", () => {
    // returnedGross 23000 = orderGross, share = 2300, items 20700
    const r = computeRefund(
      baseOrder,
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

  it("rounds a discount share of exactly .5 up", () => {
    const order: Order = {
      id: "o2",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 1000, qty: 1 },
      ],
      orderDiscountCents: 5,
      shippingPaidCents: 0,
    };
    // share = 5*1000/2000 = 2.5 -> 3, items = 997
    const r = computeRefund(order, req({ isMember: true, lines: [{ sku: "A", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(997);
  });

  it("rounds a discount share below .5 down", () => {
    const order: Order = {
      id: "o3",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 10,
      shippingPaidCents: 0,
    };
    // share = 10*1000/3000 = 3.33 -> 3, items = 997
    const r = computeRefund(order, req({ isMember: true, lines: [{ sku: "A", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(997);
  });

  it("rounds a discount share above .5 up", () => {
    const order: Order = {
      id: "o3",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 2000, qty: 1 },
      ],
      orderDiscountCents: 10,
      shippingPaidCents: 0,
    };
    // share = 10*2000/3000 = 6.67 -> 7, items = 1993
    const r = computeRefund(order, req({ isMember: true, lines: [{ sku: "B", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(1993);
  });

  it("gives no discount share when the order discount is 0", () => {
    const order: Order = { ...baseOrder, orderDiscountCents: 0 };
    const r = computeRefund(order, req({ isMember: true }));
    expect(r.itemsRefundCents).toBe(20000);
  });
});

describe("R5 restocking fee", () => {
  it("charges 10% for a non-member changed_mind return", () => {
    // items 1350, fee 135
    const r = computeRefund(baseOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(135);
    expect(r.totalCents).toBe(1215);
  });

  it("charges no fee for a member with changed_mind", () => {
    const r = computeRefund(baseOrder, req({ isMember: true }));
    expect(r.restockingFeeCents).toBe(0);
    expect(r.totalCents).toBe(18000);
  });

  it("charges no fee for a non-member with defective", () => {
    const r = computeRefund(baseOrder, req({ reason: "defective" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("charges no fee for a non-member with wrong_item", () => {
    const r = computeRefund(baseOrder, req({ reason: "wrong_item" }));
    expect(r.restockingFeeCents).toBe(0);
  });

  it("rounds a fee of exactly .5 up", () => {
    const order: Order = {
      id: "o4",
      deliveredOn: "2026-03-01",
      lines: [{ sku: "A", unitPriceCents: 1005, qty: 1 }],
      orderDiscountCents: 0,
      shippingPaidCents: 0,
    };
    // fee = 100.5 -> 101, total = 1005 - 101
    const r = computeRefund(order, req({ lines: [{ sku: "A", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(101);
    expect(r.totalCents).toBe(904);
  });

  it("rounds a fee below .5 down", () => {
    const order: Order = {
      id: "o5",
      deliveredOn: "2026-03-01",
      lines: [{ sku: "A", unitPriceCents: 1004, qty: 1 }],
      orderDiscountCents: 0,
      shippingPaidCents: 0,
    };
    // fee = 100.4 -> 100, total = 904
    const r = computeRefund(order, req({ lines: [{ sku: "A", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(904);
  });

  it("rounds a fee above .5 up", () => {
    const order: Order = {
      id: "o6",
      deliveredOn: "2026-03-01",
      lines: [{ sku: "A", unitPriceCents: 1006, qty: 1 }],
      orderDiscountCents: 0,
      shippingPaidCents: 0,
    };
    // fee = 100.6 -> 101, total = 905
    const r = computeRefund(order, req({ lines: [{ sku: "A", qty: 1 }] }));
    expect(r.restockingFeeCents).toBe(101);
    expect(r.totalCents).toBe(905);
  });

  it("applies the fee to the discounted items refund", () => {
    // whole order: items 20700, fee 2070, total 18630
    const r = computeRefund(
      baseOrder,
      req({
        lines: [
          { sku: "JACKET", qty: 1 },
          { sku: "SOCKS", qty: 2 },
        ],
      }),
    );
    expect(r.itemsRefundCents).toBe(20700);
    expect(r.restockingFeeCents).toBe(2070);
    expect(r.totalCents).toBe(18630);
  });

  it("applies the fee after the discount rounding", () => {
    const order: Order = {
      id: "o2",
      deliveredOn: "2026-03-01",
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 1 },
        { sku: "B", unitPriceCents: 1000, qty: 1 },
      ],
      orderDiscountCents: 5,
      shippingPaidCents: 0,
    };
    // items 997, fee 99.7 -> 100, total 897
    const r = computeRefund(order, req({ lines: [{ sku: "A", qty: 1 }] }));
    expect(r.itemsRefundCents).toBe(997);
    expect(r.restockingFeeCents).toBe(100);
    expect(r.totalCents).toBe(897);
  });
});

describe("R6 shipping", () => {
  it("refunds shipping in full for defective", () => {
    const r = computeRefund(baseOrder, req({ reason: "defective" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds shipping in full for wrong_item", () => {
    const r = computeRefund(baseOrder, req({ reason: "wrong_item" }));
    expect(r.shippingRefundCents).toBe(899);
  });

  it("refunds no shipping for changed_mind (non-member)", () => {
    const r = computeRefund(baseOrder, req());
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds no shipping for changed_mind (member)", () => {
    const r = computeRefund(baseOrder, req({ isMember: true }));
    expect(r.shippingRefundCents).toBe(0);
  });

  it("refunds the full shipping even for a partial return", () => {
    const r = computeRefund(
      baseOrder,
      req({ reason: "defective", lines: [{ sku: "SOCKS", qty: 1 }] }),
    );
    expect(r.shippingRefundCents).toBe(899);
  });
});

describe("R7 total", () => {
  it("defective non-member: items + shipping, no fee", () => {
    const r = computeRefund(baseOrder, req({ reason: "defective" }));
    expect(r.eligible).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(r.itemsRefundCents).toBe(18000);
    expect(r.restockingFeeCents).toBe(0);
    expect(r.shippingRefundCents).toBe(899);
    expect(r.totalCents).toBe(18899);
  });

  it("wrong_item member: items + shipping, no fee", () => {
    const r = computeRefund(baseOrder, req({ reason: "wrong_item", isMember: true }));
    expect(r.totalCents).toBe(18899);
  });

  it("changed_mind member: items only", () => {
    const r = computeRefund(baseOrder, req({ isMember: true }));
    expect(r.eligible).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(r.totalCents).toBe(18000);
  });

  it("returns integer cents", () => {
    const r = computeRefund(baseOrder, req({ lines: [{ sku: "SOCKS", qty: 1 }] }));
    expect(Number.isInteger(r.itemsRefundCents)).toBe(true);
    expect(Number.isInteger(r.restockingFeeCents)).toBe(true);
    expect(Number.isInteger(r.shippingRefundCents)).toBe(true);
    expect(Number.isInteger(r.totalCents)).toBe(true);
  });
});
