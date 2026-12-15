import { describe, expect, it } from "vitest";
import { computeRefund } from "../../src/refund";
import type { Order, ReturnRequest } from "../../src/refund";

const baseOrder = (): Order => ({
  id: "ord-1",
  deliveredOn: "2025-01-01",
  lines: [
    { sku: "A", unitPriceCents: 1000, qty: 2 },
    { sku: "B", unitPriceCents: 500, qty: 1 },
  ],
  orderDiscountCents: 250,
  shippingPaidCents: 700,
});

const baseRequest = (): ReturnRequest => ({
  lines: [{ sku: "A", qty: 1 }],
  reason: "changed_mind",
  requestedOn: "2025-01-10",
  isMember: false,
});

describe("computeRefund - eligible refunds", () => {
  it("refunds a partial changed_mind return with prorated discount, 10% fee and full shipping", () => {
    const result = computeRefund(baseOrder(), baseRequest());
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 900,
      restockingFeeCents: 90,
      shippingRefundCents: 700,
      totalCents: 1510,
    });
  });

  it("does not set a rejection reason on an eligible result", () => {
    const result = computeRefund(baseOrder(), baseRequest());
    expect(result.reason).toBeUndefined();
  });

  it("charges no restocking fee for a defective return", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), reason: "defective" });
    expect(result.restockingFeeCents).toBe(0);
    expect(result.itemsRefundCents).toBe(900);
    expect(result.totalCents).toBe(1600);
  });

  it("charges no restocking fee for a wrong_item return", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), reason: "wrong_item" });
    expect(result.eligible).toBe(true);
    expect(result.restockingFeeCents).toBe(0);
    expect(result.totalCents).toBe(1600);
  });

  it("refunds the whole order with the whole discount", () => {
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [
        { sku: "A", qty: 2 },
        { sku: "B", qty: 1 },
      ],
    };
    const result = computeRefund(baseOrder(), request);
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 2250,
      restockingFeeCents: 225,
      shippingRefundCents: 700,
      totalCents: 2725,
    });
  });

  it("sums several returned lines before prorating the discount", () => {
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [
        { sku: "A", qty: 1 },
        { sku: "B", qty: 1 },
      ],
    };
    const result = computeRefund(baseOrder(), request);
    // returned gross 1500, discount share floor(250 * 1500 / 2500) = 150
    expect(result.itemsRefundCents).toBe(1350);
    expect(result.restockingFeeCents).toBe(135);
    expect(result.totalCents).toBe(1915);
  });

  it("multiplies unit price by the returned quantity", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "A", qty: 2 }] };
    const result = computeRefund(baseOrder(), request);
    // returned gross 2000, discount share 200
    expect(result.itemsRefundCents).toBe(1800);
  });

  it("refunds full shipping even when only part of the order is returned", () => {
    const result = computeRefund(baseOrder(), baseRequest());
    expect(result.shippingRefundCents).toBe(700);
  });

  it("refunds zero shipping when none was paid", () => {
    const order = { ...baseOrder(), shippingPaidCents: 0 };
    const result = computeRefund(order, baseRequest());
    expect(result.shippingRefundCents).toBe(0);
    expect(result.totalCents).toBe(810);
  });

  it("gives the same result for members and non-members", () => {
    const member = computeRefund(baseOrder(), { ...baseRequest(), isMember: true });
    const nonMember = computeRefund(baseOrder(), { ...baseRequest(), isMember: false });
    expect(member).toEqual(nonMember);
  });

  it("ignores final_sale lines that are not part of the return", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 2 },
        { sku: "B", unitPriceCents: 500, qty: 1, finalSale: true },
      ],
    };
    const result = computeRefund(order, baseRequest());
    expect(result.eligible).toBe(true);
    expect(result.itemsRefundCents).toBe(900);
  });

  it("treats finalSale false as returnable", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [{ sku: "A", unitPriceCents: 1000, qty: 2, finalSale: false }],
      orderDiscountCents: 0,
    };
    const result = computeRefund(order, baseRequest());
    expect(result.eligible).toBe(true);
    expect(result.itemsRefundCents).toBe(1000);
  });
});

describe("computeRefund - discount proration", () => {
  it("rounds the discount share down", () => {
    const order: Order = {
      id: "ord-2",
      deliveredOn: "2025-01-01",
      lines: [
        { sku: "C", unitPriceCents: 333, qty: 1 },
        { sku: "D", unitPriceCents: 667, qty: 1 },
      ],
      orderDiscountCents: 100,
      shippingPaidCents: 0,
    };
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "C", qty: 1 }] };
    const result = computeRefund(order, request);
    // 100 * 333 / 1000 = 33.3 -> 33
    expect(result.itemsRefundCents).toBe(300);
  });

  it("applies no discount when the order discount is zero", () => {
    const order = { ...baseOrder(), orderDiscountCents: 0 };
    const result = computeRefund(order, baseRequest());
    expect(result.itemsRefundCents).toBe(1000);
    expect(result.restockingFeeCents).toBe(100);
    expect(result.totalCents).toBe(1600);
  });

  it("does not divide by zero when the order gross is zero", () => {
    const order: Order = {
      id: "ord-3",
      deliveredOn: "2025-01-01",
      lines: [{ sku: "FREE", unitPriceCents: 0, qty: 1 }],
      orderDiscountCents: 50,
      shippingPaidCents: 300,
    };
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "FREE", qty: 1 }] };
    const result = computeRefund(order, request);
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 300,
      totalCents: 300,
    });
  });

  it("refunds only shipping when the return has no lines", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [] };
    const result = computeRefund(baseOrder(), request);
    expect(result).toEqual({
      eligible: true,
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 700,
      totalCents: 700,
    });
  });
});

describe("computeRefund - restocking fee rounding", () => {
  const singleLineOrder = (price: number): Order => ({
    id: "ord-4",
    deliveredOn: "2025-01-01",
    lines: [{ sku: "X", unitPriceCents: price, qty: 1 }],
    orderDiscountCents: 0,
    shippingPaidCents: 0,
  });
  const requestX: ReturnRequest = { ...baseRequest(), lines: [{ sku: "X", qty: 1 }] };

  it("rounds a .5 fee up", () => {
    const result = computeRefund(singleLineOrder(25), requestX);
    expect(result.restockingFeeCents).toBe(3);
    expect(result.totalCents).toBe(22);
  });

  it("rounds a fee below .5 down", () => {
    const result = computeRefund(singleLineOrder(24), requestX);
    expect(result.restockingFeeCents).toBe(2);
    expect(result.totalCents).toBe(22);
  });

  it("rounds a fee above .5 up", () => {
    const result = computeRefund(singleLineOrder(26), requestX);
    expect(result.restockingFeeCents).toBe(3);
    expect(result.totalCents).toBe(23);
  });

  it("charges zero fee on a zero items refund", () => {
    const result = computeRefund(singleLineOrder(0), requestX);
    expect(result.restockingFeeCents).toBe(0);
  });
});

describe("computeRefund - return window for changed_mind (30 days)", () => {
  it("accepts a request on the day of delivery", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), requestedOn: "2025-01-01" });
    expect(result.eligible).toBe(true);
  });

  it("accepts a request 29 days after delivery", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), requestedOn: "2025-01-30" });
    expect(result.eligible).toBe(true);
  });

  it("rejects a request exactly 30 days after delivery", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), requestedOn: "2025-01-31" });
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("window_expired");
  });

  it("rejects a request well past 30 days", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), requestedOn: "2025-06-01" });
    expect(result.reason).toBe("window_expired");
  });
});

describe("computeRefund - return window for fault reasons (90 days)", () => {
  it("accepts a defective request 89 days after delivery", () => {
    const result = computeRefund(baseOrder(), {
      ...baseRequest(),
      reason: "defective",
      requestedOn: "2025-03-31",
    });
    expect(result.eligible).toBe(true);
  });

  it("rejects a defective request exactly 90 days after delivery", () => {
    const result = computeRefund(baseOrder(), {
      ...baseRequest(),
      reason: "defective",
      requestedOn: "2025-04-01",
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("window_expired");
  });

  it("accepts a wrong_item request 89 days after delivery", () => {
    const result = computeRefund(baseOrder(), {
      ...baseRequest(),
      reason: "wrong_item",
      requestedOn: "2025-03-31",
    });
    expect(result.eligible).toBe(true);
  });

  it("rejects a wrong_item request exactly 90 days after delivery", () => {
    const result = computeRefund(baseOrder(), {
      ...baseRequest(),
      reason: "wrong_item",
      requestedOn: "2025-04-01",
    });
    expect(result.reason).toBe("window_expired");
  });

  it("accepts a defective request 45 days after delivery, beyond the changed_mind window", () => {
    const result = computeRefund(baseOrder(), {
      ...baseRequest(),
      reason: "defective",
      requestedOn: "2025-02-15",
    });
    expect(result.eligible).toBe(true);
  });
});

describe("computeRefund - rejections", () => {
  it("returns a fully zeroed result when the window expired", () => {
    const result = computeRefund(baseOrder(), { ...baseRequest(), requestedOn: "2025-01-31" });
    expect(result).toEqual({
      eligible: false,
      reason: "window_expired",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("rejects a returned final_sale line with reason final_sale", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 2 },
        { sku: "B", unitPriceCents: 500, qty: 1, finalSale: true },
      ],
    };
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "B", qty: 1 }] };
    expect(computeRefund(order, request)).toEqual({
      eligible: false,
      reason: "final_sale",
      itemsRefundCents: 0,
      restockingFeeCents: 0,
      shippingRefundCents: 0,
      totalCents: 0,
    });
  });

  it("rejects the whole return when one of several returned lines is final_sale", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [
        { sku: "A", unitPriceCents: 1000, qty: 2 },
        { sku: "B", unitPriceCents: 500, qty: 1, finalSale: true },
      ],
    };
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [
        { sku: "A", qty: 1 },
        { sku: "B", qty: 1 },
      ],
    };
    const result = computeRefund(order, request);
    expect(result.eligible).toBe(false);
    expect(result.reason).toBe("final_sale");
  });

  it("rejects a defective return of a final_sale line", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [{ sku: "A", unitPriceCents: 1000, qty: 2, finalSale: true }],
    };
    const result = computeRefund(order, { ...baseRequest(), reason: "defective" });
    expect(result.reason).toBe("final_sale");
  });

  it("reports window_expired rather than final_sale when both apply", () => {
    const order: Order = {
      ...baseOrder(),
      lines: [{ sku: "A", unitPriceCents: 1000, qty: 2, finalSale: true }],
    };
    const result = computeRefund(order, { ...baseRequest(), requestedOn: "2025-01-31" });
    expect(result.reason).toBe("window_expired");
  });
});

describe("computeRefund - thrown errors", () => {
  it("throws an Error naming the SKU and order when the SKU is not in the order", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "ZZZ", qty: 1 }] };
    expect(() => computeRefund(baseOrder(), request)).toThrow("SKU ZZZ is not in order ord-1");
  });

  it("throws for an unknown SKU even when other lines are valid", () => {
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [
        { sku: "A", qty: 1 },
        { sku: "ZZZ", qty: 1 },
      ],
    };
    expect(() => computeRefund(baseOrder(), request)).toThrow("SKU ZZZ is not in order ord-1");
  });

  it("throws for an unknown SKU even when the window has expired", () => {
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [{ sku: "ZZZ", qty: 1 }],
      requestedOn: "2025-06-01",
    };
    expect(() => computeRefund(baseOrder(), request)).toThrow("SKU ZZZ is not in order ord-1");
  });

  it("throws a RangeError for quantity zero", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "A", qty: 0 }] };
    expect(() => computeRefund(baseOrder(), request)).toThrow(RangeError);
    expect(() => computeRefund(baseOrder(), request)).toThrow("invalid qty for A");
  });

  it("throws a RangeError for a negative quantity", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "A", qty: -1 }] };
    expect(() => computeRefund(baseOrder(), request)).toThrow(RangeError);
  });

  it("throws a RangeError for a fractional quantity", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "A", qty: 1.5 }] };
    expect(() => computeRefund(baseOrder(), request)).toThrow(RangeError);
  });

  it("throws a RangeError for a NaN quantity", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "A", qty: Number.NaN }] };
    expect(() => computeRefund(baseOrder(), request)).toThrow(RangeError);
  });

  it("throws a RangeError for an invalid quantity even when the window has expired", () => {
    const request: ReturnRequest = {
      ...baseRequest(),
      lines: [{ sku: "A", qty: 0 }],
      requestedOn: "2025-06-01",
    };
    expect(() => computeRefund(baseOrder(), request)).toThrow(RangeError);
  });

  it("accepts a quantity of exactly one", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "B", qty: 1 }] };
    expect(() => computeRefund(baseOrder(), request)).not.toThrow();
  });

  it("does not mistake an unknown SKU error for a RangeError", () => {
    const request: ReturnRequest = { ...baseRequest(), lines: [{ sku: "ZZZ", qty: 1 }] };
    expect(() => computeRefund(baseOrder(), request)).not.toThrow(RangeError);
  });
});
