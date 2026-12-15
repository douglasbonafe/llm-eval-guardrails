import { describe, it, expect } from "vitest";
import { computeRefund } from "../../src/refund";
import type { Order, ReturnRequest } from "../../src/refund";

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "o1",
    deliveredOn: "2024-01-01",
    lines: [
      { sku: "A", unitPriceCents: 1000, qty: 2 },
      { sku: "B", unitPriceCents: 500, qty: 1 },
    ],
    orderDiscountCents: 0,
    shippingPaidCents: 0,
    ...overrides,
  };
}

function makeRequest(overrides: Partial<ReturnRequest> = {}): ReturnRequest {
  return {
    lines: [{ sku: "A", qty: 1 }],
    reason: "changed_mind",
    requestedOn: "2024-01-10",
    isMember: false,
    ...overrides,
  };
}

describe("computeRefund - errors", () => {
  it("throws an Error naming the sku and order when the sku is not in the order", () => {
    expect(() =>
      computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "ZZZ", qty: 1 }] })),
    ).toThrow("SKU ZZZ is not in order o1");
  });

  it("throws when a later request line has an unknown sku even if the first is valid", () => {
    expect(() =>
      computeRefund(
        makeOrder(),
        makeRequest({
          lines: [
            { sku: "A", qty: 1 },
            { sku: "NOPE", qty: 1 },
          ],
        }),
      ),
    ).toThrow("SKU NOPE is not in order o1");
  });

  it("throws RangeError when qty is 0", () => {
    const call = () => computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: 0 }] }));
    expect(call).toThrow(RangeError);
    expect(call).toThrow("invalid qty for A");
  });

  it("throws RangeError when qty is negative", () => {
    expect(() =>
      computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: -1 }] })),
    ).toThrow(RangeError);
  });

  it("throws RangeError when qty is not an integer", () => {
    expect(() =>
      computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: 1.5 }] })),
    ).toThrow(RangeError);
  });

  it("throws RangeError when qty is NaN", () => {
    expect(() =>
      computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: Number.NaN }] })),
    ).toThrow(RangeError);
  });

  it("throws RangeError for an invalid qty on the second request line", () => {
    expect(() =>
      computeRefund(
        makeOrder(),
        makeRequest({
          lines: [
            { sku: "A", qty: 1 },
            { sku: "B", qty: 0 },
          ],
        }),
      ),
    ).toThrow("invalid qty for B");
  });

  it("throws for an unknown sku even when the window has expired", () => {
    expect(() =>
      computeRefund(
        makeOrder(),
        makeRequest({ lines: [{ sku: "ZZZ", qty: 1 }], requestedOn: "2025-01-01" }),
      ),
    ).toThrow("SKU ZZZ is not in order o1");
  });

  it("throws for an invalid qty even when the window has expired", () => {
    expect(() =>
      computeRefund(
        makeOrder(),
        makeRequest({ lines: [{ sku: "A", qty: 0 }], requestedOn: "2025-01-01" }),
      ),
    ).toThrow(RangeError);
  });
});

describe("computeRefund - return window for changed_mind", () => {
  it("is eligible on the day of delivery (age 0)", () => {
    const result = computeRefund(makeOrder(), makeRequest({ requestedOn: "2024-01-01" }));
    expect(result.eligible).toBe(true);
  });

  it("is eligible at age 29 days", () => {
    const result = computeRefund(makeOrder(), makeRequest({ requestedOn: "2024-01-30" }));
    expect(result.eligible).toBe(true);
  });

  it("is rejected as window_expired at exactly 30 days", () => {
    const result = computeRefund(makeOrder(), makeRequest({ requestedOn: "2024-01-31" }));
    expect(result).toEqual({
      eligible: false,
      reason: "window_expired",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("is rejected as window_expired well past 30 days", () => {
    const result = computeRefund(makeOrder(), makeRequest({ requestedOn: "2024-06-01" }));
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("window_expired");
  });

  it("counts days correctly across a month boundary", () => {
    const order = makeOrder({ deliveredOn: "2024-02-15" });
    expect(computeRefund(order, makeRequest({ requestedOn: "2024-03-15" })).eligible).toBe(true);
    expect(computeRefund(order, makeRequest({ requestedOn: "2024-03-16" })).reason).toBe(
      "window_expired",
    );
  });

  it("counts days correctly across a year boundary", () => {
    const order = makeOrder({ deliveredOn: "2023-12-20" });
    expect(computeRefund(order, makeRequest({ requestedOn: "2024-01-18" })).eligible).toBe(true);
    expect(computeRefund(order, makeRequest({ requestedOn: "2024-01-19" })).reason).toBe(
      "window_expired",
    );
  });
});

describe("computeRefund - return window for fault reasons", () => {
  it("allows defective at age 30 days, which would expire for changed_mind", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "defective", requestedOn: "2024-01-31" }),
    );
    expect(result.eligible).toBe(true);
  });

  it("allows wrong_item at age 30 days, which would expire for changed_mind", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "wrong_item", requestedOn: "2024-01-31" }),
    );
    expect(result.eligible).toBe(true);
  });

  it("allows defective at age 89 days", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "defective", requestedOn: "2024-03-30" }),
    );
    expect(result.eligible).toBe(true);
  });

  it("rejects defective as window_expired at exactly 90 days", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "defective", requestedOn: "2024-03-31" }),
    );
    expect(result).toEqual({
      eligible: false,
      reason: "window_expired",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("allows wrong_item at age 89 days", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "wrong_item", requestedOn: "2024-03-30" }),
    );
    expect(result.eligible).toBe(true);
  });

  it("rejects wrong_item as window_expired at exactly 90 days", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({ reason: "wrong_item", requestedOn: "2024-03-31" }),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("window_expired");
  });
});

describe("computeRefund - final sale", () => {
  const finalSaleOrder = () =>
    makeOrder({
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 2 },
        { sku: "F", unitPriceCents: 300, qty: 1, finalSale: true },
      ],
    });

  it("rejects with final_sale when a returned line is final sale", () => {
    const result = computeRefund(
      finalSaleOrder(),
      makeRequest({ lines: [{ sku: "F", qty: 1 }] }),
    );
    expect(result).toEqual({
      eligible: false,
      reason: "final_sale",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("rejects with final_sale when only one of several returned lines is final sale", () => {
    const result = computeRefund(
      finalSaleOrder(),
      makeRequest({
        lines: [
          { sku: "A", qty: 1 },
          { sku: "F", qty: 1 },
        ],
      }),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("final_sale");
  });

  it("rejects final sale lines even for a defective return", () => {
    const result = computeRefund(
      finalSaleOrder(),
      makeRequest({ lines: [{ sku: "F", qty: 1 }], reason: "defective" }),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("final_sale");
  });

  it("does not reject when a final sale line exists in the order but is not returned", () => {
    const result = computeRefund(
      finalSaleOrder(),
      makeRequest({ lines: [{ sku: "A", qty: 1 }] }),
    );
    expect(result.eligible).toBe(true);
  });

  it("treats finalSale false as returnable", () => {
    const order = makeOrder({
      lines: [{ sku: "A", unitPriceCents: 1000, qty: 2, finalSale: false }],
    });
    const result = computeRefund(order, makeRequest());
    expect(result.eligible).toBe(true);
  });

  it("reports window_expired rather than final_sale when both apply", () => {
    const result = computeRefund(
      finalSaleOrder(),
      makeRequest({ lines: [{ sku: "F", qty: 1 }], requestedOn: "2024-06-01" }),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("window_expired");
  });
});

describe("computeRefund - eligible amounts", () => {
  it("refunds one unit of a changed_mind return with a 10 percent restocking fee", () => {
    const result = computeRefund(makeOrder(), makeRequest());
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 1000,
      restockingFeeCents: 100,
      shippingRefundCents: 0,
      totalCents: 900,
    });
  });

  it("does not set a reason on an eligible result", () => {
    const result = computeRefund(makeOrder(), makeRequest());
    expect(result.reason).toBeUndefined();
  });

  it("refunds a partial quantity of a line", () => {
    const result = computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: 1 }] }));
    expect(result.itemsRefundCents).toBe(1000);
  });

  it("refunds the full quantity of a line", () => {
    const result = computeRefund(makeOrder(), makeRequest({ lines: [{ sku: "A", qty: 2 }] }));
    expect(result.itemsRefundCents).toBe(2000);
    expect(result.restockingFeeCents).toBe(200);
    expect(result.totalCents).toBe(1800);
  });

  it("sums multiple returned lines", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({
        lines: [
          { sku: "A", qty: 2 },
          { sku: "B", qty: 1 },
        ],
      }),
    );
    expect(result.itemsRefundCents).toBe(2500);
    expect(result.restockingFeeCents).toBe(250);
    expect(result.totalCents).toBe(2250);
  });

  it("sums repeated request lines for the same sku", () => {
    const result = computeRefund(
      makeOrder(),
      makeRequest({
        lines: [
          { sku: "A", qty: 1 },
          { sku: "A", qty: 1 },
        ],
      }),
    );
    expect(result.itemsRefundCents).toBe(2000);
  });

  it("charges no restocking fee for defective returns", () => {
    const result = computeRefund(makeOrder(), makeRequest({ reason: "defective" }));
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 1000,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 1000,
    });
  });

  it("charges no restocking fee for wrong_item returns", () => {
    const result = computeRefund(makeOrder(), makeRequest({ reason: "wrong_item" }));
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 1000,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 1000,
    });
  });

  it("gives the same result for members and non-members", () => {
    const member = computeRefund(makeOrder(), makeRequest({ isMember: true }));
    const nonMember = computeRefund(makeOrder(), makeRequest({ isMember: false }));
    expect(member).toEqual({
      eligible: true,
      itemsRefundCents: 1000,
      restockingFeeCents: 100,
      shippingRefundCents: 0,
      totalCents: 900,
    });
    expect(nonMember).toEqual(member);
  });
});

describe("computeRefund - shipping refund", () => {
  it("refunds the shipping paid on a changed_mind return and adds it to the total", () => {
    const result = computeRefund(makeOrder({ shippingPaidCents: 599 }), makeRequest());
    expect(result.shippingRefundCents).toBe(599);
    expect(result.totalCents).toBe(1499);
  });

  it("refunds the shipping paid on a defective return and adds it to the total", () => {
    const result = computeRefund(
      makeOrder({ shippingPaidCents: 599 }),
      makeRequest({ reason: "defective" }),
    );
    expect(result.shippingRefundCents).toBe(599);
    expect(result.totalCents).toBe(1599);
  });

  it("refunds full shipping even when only part of the order is returned", () => {
    const result = computeRefund(
      makeOrder({ shippingPaidCents: 400 }),
      makeRequest({ lines: [{ sku: "B", qty: 1 }], reason: "wrong_item" }),
    );
    expect(result.itemsRefundCents).toBe(500);
    expect(result.shippingRefundCents).toBe(400);
    expect(result.totalCents).toBe(900);
  });

  it("does not apply the restocking fee to shipping", () => {
    const result = computeRefund(makeOrder({ shippingPaidCents: 1000 }), makeRequest());
    expect(result.restockingFeeCents).toBe(100);
    expect(result.totalCents).toBe(1900);
  });
});

describe("computeRefund - order discount allocation", () => {
  it("allocates a proportional share of the discount to the returned items", () => {
    const result = computeRefund(
      makeOrder({ orderDiscountCents: 250 }),
      makeRequest({ lines: [{ sku: "B", qty: 1 }], reason: "defective" }),
    );
    expect(result.itemsRefundCents).toBe(450);
    expect(result.totalCents).toBe(450);
  });

  it("applies the restocking fee on the discounted items amount", () => {
    const result = computeRefund(
      makeOrder({ orderDiscountCents: 250 }),
      makeRequest({ lines: [{ sku: "B", qty: 1 }] }),
    );
    expect(result.itemsRefundCents).toBe(450);
    expect(result.restockingFeeCents).toBe(45);
    expect(result.totalCents).toBe(405);
  });

  it("floors a fractional discount share", () => {
    const result = computeRefund(
      makeOrder({ orderDiscountCents: 101 }),
      makeRequest({ reason: "defective" }),
    );
    expect(result.itemsRefundCents).toBe(960);
  });

  it("floors a discount share even when the fraction is above one half", () => {
    const result = computeRefund(
      makeOrder({ orderDiscountCents: 104 }),
      makeRequest({ reason: "defective" }),
    );
    expect(result.itemsRefundCents).toBe(959);
  });

  it("computes the restocking fee from the floored discount share", () => {
    const result = computeRefund(makeOrder({ orderDiscountCents: 104 }), makeRequest());
    expect(result.itemsRefundCents).toBe(959);
    expect(result.restockingFeeCents).toBe(96);
    expect(result.totalCents).toBe(863);
  });

  it("returns the whole discount when the whole order is returned", () => {
    const result = computeRefund(
      makeOrder({ orderDiscountCents: 250 }),
      makeRequest({
        lines: [
          { sku: "A", qty: 2 },
          { sku: "B", qty: 1 },
        ],
        reason: "defective",
      }),
    );
    expect(result.itemsRefundCents).toBe(2250);
  });

  it("refunds zero items when the discount equals the returned gross", () => {
    const order = makeOrder({
      lines: [{ sku: "A", unitPriceCents: 1000, qty: 1 }],
      orderDiscountCents: 1000,
      shippingPaidCents: 200,
    });
    const result = computeRefund(order, makeRequest());
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 200,
      totalCents: 200,
    });
  });
});

describe("computeRefund - zero-value orders", () => {
  it("treats the discount share as zero when the order gross is zero", () => {
    const order = makeOrder({
      lines: [{ sku: "FREE", unitPriceCents: 0, qty: 1 }],
      orderDiscountCents: 50,
      shippingPaidCents: 200,
    });
    const result = computeRefund(order, makeRequest({ lines: [{ sku: "FREE", qty: 1 }] }));
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 200,
      totalCents: 200,
    });
  });

  it("refunds only shipping for a zero-price line with no discount", () => {
    const order = makeOrder({
      lines: [{ sku: "FREE", unitPriceCents: 0, qty: 3 }],
      shippingPaidCents: 350,
    });
    const result = computeRefund(
      order,
      makeRequest({ lines: [{ sku: "FREE", qty: 2 }], reason: "defective" }),
    );
    expect(result.itemsRefundCents).toBe(0);
    expect(result.totalCents).toBe(350);
  });
});

describe("computeRefund - restocking fee rounding", () => {
  const singleLine = (price: number) =>
    makeOrder({ lines: [{ sku: "S", unitPriceCents: price, qty: 1 }] });
  const request = () => makeRequest({ lines: [{ sku: "S", qty: 1 }] });

  it("rounds a fee of exactly x.5 up", () => {
    const result = computeRefund(singleLine(1005), request());
    expect(result.restockingFeeCents).toBe(101);
    expect(result.totalCents).toBe(904);
  });

  it("rounds another exact half up", () => {
    const result = computeRefund(singleLine(1015), request());
    expect(result.restockingFeeCents).toBe(102);
    expect(result.totalCents).toBe(913);
  });

  it("rounds a fee below one half down", () => {
    const result = computeRefund(singleLine(1004), request());
    expect(result.restockingFeeCents).toBe(100);
    expect(result.totalCents).toBe(904);
  });

  it("rounds a fee above one half up", () => {
    const result = computeRefund(singleLine(1006), request());
    expect(result.restockingFeeCents).toBe(101);
    expect(result.totalCents).toBe(905);
  });

  it("charges a zero fee on a zero items amount", () => {
    const result = computeRefund(singleLine(0), request());
    expect(result.restockingFeeCents).toBe(0);
  });
});
