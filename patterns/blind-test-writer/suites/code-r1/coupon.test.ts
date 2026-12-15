import { describe, it, expect } from "vitest";
import { applyCoupon } from "../../src/coupon";
import type { ApplyCouponInput, CartLine, Coupon } from "../../src/coupon";

const line = (over: Partial<CartLine> = {}): CartLine => ({
  sku: "A",
  priceCents: 1000,
  qty: 1,
  onSale: false,
  ...over,
});

const pct = (over: Partial<Coupon> = {}): Coupon => ({
  code: "PCT10",
  kind: "percent",
  value: 10,
  minSubtotalCents: 0,
  expiresOn: "2030-01-01",
  ...over,
});

const fixed = (over: Partial<Coupon> = {}): Coupon => ({
  code: "FIX5",
  kind: "fixed",
  value: 500,
  minSubtotalCents: 0,
  expiresOn: "2030-01-01",
  ...over,
});

const input = (over: Partial<ApplyCouponInput> = {}): ApplyCouponInput => ({
  typedCode: "PCT10",
  catalog: [pct(), fixed()],
  lines: [line()],
  appliedCodes: [],
  today: "2029-12-31",
  ...over,
});

describe("applyCoupon - success", () => {
  it("applies a percent coupon to a single line", () => {
    expect(applyCoupon(input())).toEqual({
      ok: true,
      code: "PCT10",
      discountCents: 100,
      totalCents: 900,
    });
  });

  it("applies a fixed coupon as a flat amount in cents", () => {
    expect(applyCoupon(input({ typedCode: "FIX5" }))).toEqual({
      ok: true,
      code: "FIX5",
      discountCents: 500,
      totalCents: 500,
    });
  });

  it("multiplies price by quantity when computing the subtotal", () => {
    const r = applyCoupon(input({ lines: [line({ priceCents: 500, qty: 3 })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 150, totalCents: 1350 });
  });

  it("sums several lines into the subtotal", () => {
    const r = applyCoupon(
      input({
        lines: [line({ sku: "A", priceCents: 1000, qty: 1 }), line({ sku: "B", priceCents: 250, qty: 4 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 200, totalCents: 1800 });
  });

  it("returns the catalog coupon code in the result", () => {
    const r = applyCoupon(input({ typedCode: "FIX5" }));
    expect(r.ok && r.code).toBe("FIX5");
  });

  it("picks the matching coupon among several in the catalog", () => {
    const r = applyCoupon(
      input({
        typedCode: "B20",
        catalog: [pct({ code: "A10", value: 10 }), pct({ code: "B20", value: 20 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "B20", discountCents: 200, totalCents: 800 });
  });
});

describe("applyCoupon - percent rounding", () => {
  it("rounds a fractional discount below .5 down", () => {
    // 10% of 1004 = 100.4
    const r = applyCoupon(input({ lines: [line({ priceCents: 1004 })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 100, totalCents: 904 });
  });

  it("rounds a fractional discount of exactly .5 up", () => {
    // 10% of 1005 = 100.5
    const r = applyCoupon(input({ lines: [line({ priceCents: 1005 })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 101, totalCents: 904 });
  });

  it("rounds a fractional discount above .5 up", () => {
    // 10% of 1006 = 100.6
    const r = applyCoupon(input({ lines: [line({ priceCents: 1006 })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 101, totalCents: 905 });
  });

  it("gives a 100 percent coupon the whole subtotal", () => {
    const r = applyCoupon(
      input({ typedCode: "FREE", catalog: [pct({ code: "FREE", value: 100 })], lines: [line({ priceCents: 1234 })] }),
    );
    expect(r).toEqual({ ok: true, code: "FREE", discountCents: 1234, totalCents: 0 });
  });

  it("gives a 1 percent coupon one percent of the subtotal", () => {
    const r = applyCoupon(
      input({ typedCode: "ONE", catalog: [pct({ code: "ONE", value: 1 })], lines: [line({ priceCents: 5000 })] }),
    );
    expect(r).toEqual({ ok: true, code: "ONE", discountCents: 50, totalCents: 4950 });
  });
});

describe("applyCoupon - maxDiscountCents cap", () => {
  it("caps a percent discount at maxDiscountCents when it would exceed it", () => {
    const r = applyCoupon(
      input({
        catalog: [pct({ value: 50, maxDiscountCents: 300 })],
        lines: [line({ priceCents: 2000 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 300, totalCents: 1700 });
  });

  it("does not cap when the discount equals maxDiscountCents", () => {
    const r = applyCoupon(
      input({
        catalog: [pct({ value: 10, maxDiscountCents: 200 })],
        lines: [line({ priceCents: 2000 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 200, totalCents: 1800 });
  });

  it("does not cap when the discount is below maxDiscountCents", () => {
    const r = applyCoupon(
      input({
        catalog: [pct({ value: 10, maxDiscountCents: 5000 })],
        lines: [line({ priceCents: 2000 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 200, totalCents: 1800 });
  });
});

describe("applyCoupon - fixed discount larger than the cart", () => {
  it("never discounts more than the subtotal", () => {
    const r = applyCoupon(
      input({
        typedCode: "FIX5",
        lines: [line({ priceCents: 300 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "FIX5", discountCents: 300, totalCents: 0 });
  });

  it("never returns a negative total", () => {
    const r = applyCoupon(input({ typedCode: "FIX5", lines: [line({ priceCents: 1 })] }));
    expect(r.totalCents).toBe(0);
  });
});

describe("applyCoupon - on-sale lines", () => {
  it("applies a percent discount only to lines that are not on sale", () => {
    const r = applyCoupon(
      input({
        lines: [line({ sku: "A", priceCents: 1000, onSale: false }), line({ sku: "B", priceCents: 1000, onSale: true })],
      }),
    );
    // 10% of the 1000 eligible; total still includes the sale line: 2000 - 100
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 100, totalCents: 1900 });
  });

  it("gives no percent discount when every line is on sale", () => {
    const r = applyCoupon(input({ lines: [line({ priceCents: 1000, onSale: true })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 0, totalCents: 1000 });
  });
});

describe("applyCoupon - unknown_code", () => {
  it("rejects a code that is not in the catalog", () => {
    expect(applyCoupon(input({ typedCode: "NOPE" }))).toEqual({
      ok: false,
      reason: "unknown_code",
      discountCents: 0,
      totalCents: 1000,
    });
  });

  it("rejects any code when the catalog is empty", () => {
    expect(applyCoupon(input({ catalog: [] }))).toEqual({
      ok: false,
      reason: "unknown_code",
      discountCents: 0,
      totalCents: 1000,
    });
  });

  it("rejects an empty typed code", () => {
    const r = applyCoupon(input({ typedCode: "" }));
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 1000 });
  });

  it("reports the full subtotal as the total on rejection", () => {
    const r = applyCoupon(
      input({ typedCode: "NOPE", lines: [line({ priceCents: 700, qty: 2 }), line({ priceCents: 100, onSale: true })] }),
    );
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 1500 });
  });

  it("reports a zero total for an empty cart on rejection", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", lines: [] }));
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 0 });
  });
});

describe("applyCoupon - expired", () => {
  it("rejects a coupon whose expiry date is before today", () => {
    const r = applyCoupon(input({ today: "2030-01-02" }));
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 1000 });
  });

  it("accepts a coupon on its expiry date because expiresOn is inclusive", () => {
    const r = applyCoupon(input({ today: "2030-01-01" }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 100, totalCents: 900 });
  });

  it("accepts a coupon the day before its expiry date", () => {
    const r = applyCoupon(input({ today: "2029-12-31" }));
    expect(r.ok).toBe(true);
  });

  it("rejects a coupon one day after expiry across a month boundary", () => {
    const r = applyCoupon(input({ catalog: [pct({ expiresOn: "2024-01-31" })], today: "2024-02-01" }));
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 1000 });
  });

  it("rejects an expired coupon even when the cart is below the minimum", () => {
    const r = applyCoupon(
      input({ catalog: [pct({ expiresOn: "2020-01-01", minSubtotalCents: 999999 })] }),
    );
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 1000 });
  });
});

describe("applyCoupon - not_stackable", () => {
  it("rejects a code that is already applied to the cart", () => {
    const r = applyCoupon(input({ appliedCodes: ["PCT10"] }));
    expect(r).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 1000 });
  });

  it("rejects a coupon when a different code is already applied", () => {
    const r = applyCoupon(input({ appliedCodes: ["FIX5"] }));
    expect(r).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 1000 });
  });

  it("accepts a coupon when no codes are applied", () => {
    expect(applyCoupon(input({ appliedCodes: [] })).ok).toBe(true);
  });
});

describe("applyCoupon - below_minimum", () => {
  it("rejects a cart whose subtotal is one cent below the minimum", () => {
    const r = applyCoupon(input({ catalog: [pct({ minSubtotalCents: 1001 })] }));
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 1000 });
  });

  it("accepts a cart whose subtotal equals the minimum exactly", () => {
    const r = applyCoupon(input({ catalog: [pct({ minSubtotalCents: 1000 })] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 100, totalCents: 900 });
  });

  it("accepts a cart whose subtotal is one cent above the minimum", () => {
    const r = applyCoupon(input({ catalog: [pct({ minSubtotalCents: 999 })] }));
    expect(r.ok).toBe(true);
  });

  it("rejects an empty cart when the minimum is positive", () => {
    const r = applyCoupon(input({ catalog: [pct({ minSubtotalCents: 1 })], lines: [] }));
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 0 });
  });

  it("accepts an empty cart when the minimum is zero", () => {
    const r = applyCoupon(input({ lines: [] }));
    expect(r).toEqual({ ok: true, code: "PCT10", discountCents: 0, totalCents: 0 });
  });
});

describe("applyCoupon - rule precedence", () => {
  it("reports unknown_code before checking anything else", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", appliedCodes: ["FIX5"], today: "2099-01-01" }));
    expect(r.ok === false && r.reason).toBe("unknown_code");
  });

  it("reports expired before not_stackable", () => {
    const r = applyCoupon(input({ catalog: [pct({ expiresOn: "2020-01-01" })], appliedCodes: ["FIX5"] }));
    expect(r.ok === false && r.reason).toBe("expired");
  });

  it("reports not_stackable before below_minimum", () => {
    const r = applyCoupon(input({ catalog: [pct({ minSubtotalCents: 999999 })], appliedCodes: ["FIX5"] }));
    expect(r.ok === false && r.reason).toBe("not_stackable");
  });
});

describe("applyCoupon - purity", () => {
  it("does not mutate its input", () => {
    const i = input({ appliedCodes: [] });
    const snapshot = JSON.parse(JSON.stringify(i));
    applyCoupon(i);
    expect(i).toEqual(snapshot);
  });
});
