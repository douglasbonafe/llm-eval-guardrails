import { describe, it, expect } from "vitest";
import { applyCoupon } from "../../src/coupon";
import type { ApplyCouponInput, Coupon, CartLine } from "../../src/coupon";

const line = (priceCents: number, qty = 1, onSale = false, sku = "SKU"): CartLine => ({
  sku,
  priceCents,
  qty,
  onSale,
});

const percent = (code: string, value: number, extra: Partial<Coupon> = {}): Coupon => ({
  code,
  kind: "percent",
  value,
  minSubtotalCents: 0,
  expiresOn: "2030-01-01",
  ...extra,
});

const fixed = (code: string, value: number, extra: Partial<Coupon> = {}): Coupon => ({
  code,
  kind: "fixed",
  value,
  minSubtotalCents: 0,
  expiresOn: "2030-01-01",
  ...extra,
});

const input = (overrides: Partial<ApplyCouponInput>): ApplyCouponInput => ({
  typedCode: "SAVE",
  catalog: [],
  lines: [line(10000)],
  appliedCodes: [],
  today: "2026-06-15",
  ...overrides,
});

describe("applyCoupon - unknown_code", () => {
  it("rejects a code that is not in the catalog", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", catalog: [percent("SAVE", 10)] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 10000 });
  });

  it("rejects any code when the catalog is empty", () => {
    const result = applyCoupon(input({ typedCode: "SAVE", catalog: [] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 10000 });
  });

  it("rejects an empty typed code", () => {
    const result = applyCoupon(input({ typedCode: "", catalog: [percent("SAVE", 10)] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 10000 });
  });

  it("returns a total of zero for an unknown code on an empty cart", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", catalog: [], lines: [] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 0 });
  });

  it("reports the full subtotal including sale lines when the code is unknown", () => {
    const result = applyCoupon(
      input({ typedCode: "NOPE", catalog: [], lines: [line(4000, 1, false), line(1000, 2, true)] }),
    );
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 6000 });
  });
});

describe("applyCoupon - percent discounts", () => {
  it("applies a 10 percent coupon to a 10000 cent cart", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 10)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("applies a 100 percent coupon and leaves a total of zero", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 100)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 10000, totalCents: 0 });
  });

  it("applies a 1 percent coupon", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 1)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 100, totalCents: 9900 });
  });

  it("rounds a fractional discount below one half down", () => {
    // 15% of 1001 = 150.15
    const result = applyCoupon(input({ catalog: [percent("SAVE", 15)], lines: [line(1001)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 150, totalCents: 851 });
  });

  it("rounds a discount of exactly one half up", () => {
    // 50% of 1001 = 500.5
    const result = applyCoupon(input({ catalog: [percent("SAVE", 50)], lines: [line(1001)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 501, totalCents: 500 });
  });

  it("rounds a fractional discount above one half up", () => {
    // 15% of 1005 = 150.75
    const result = applyCoupon(input({ catalog: [percent("SAVE", 15)], lines: [line(1005)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 151, totalCents: 854 });
  });

  it("multiplies price by quantity when computing the subtotal", () => {
    // 2500 x 3 = 7500, 20% = 1500
    const result = applyCoupon(input({ catalog: [percent("SAVE", 20)], lines: [line(2500, 3)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1500, totalCents: 6000 });
  });

  it("sums several lines into one subtotal", () => {
    // 3000 + 2000 + 5000 = 10000, 25% = 2500
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 25)], lines: [line(3000), line(1000, 2), line(5000)] }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 2500, totalCents: 7500 });
  });
});

describe("applyCoupon - fixed discounts", () => {
  it("subtracts a fixed amount in cents", () => {
    const result = applyCoupon(input({ catalog: [fixed("SAVE", 500)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 500, totalCents: 9500 });
  });

  it("does not let a fixed discount push the total below zero", () => {
    const result = applyCoupon(input({ catalog: [fixed("SAVE", 5000)], lines: [line(3000)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 3000, totalCents: 0 });
  });

  it("allows a fixed discount equal to the subtotal", () => {
    const result = applyCoupon(input({ catalog: [fixed("SAVE", 3000)], lines: [line(3000)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 3000, totalCents: 0 });
  });
});

describe("applyCoupon - sale items", () => {
  it("excludes on-sale lines from a percent discount but keeps them in the total", () => {
    // eligible 10000, sale 5000, 10% of eligible = 1000, total 15000 - 1000
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10)], lines: [line(10000), line(5000, 1, true)] }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 14000 });
  });

  it("gives a zero percent discount when every line is on sale", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 10)], lines: [line(5000, 2, true)] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 0, totalCents: 10000 });
  });

  it("does not let a fixed discount exceed the eligible subtotal", () => {
    // eligible 2000, fixed 5000 -> discount 2000, total 2000 + 4000 - 2000
    const result = applyCoupon(
      input({ catalog: [fixed("SAVE", 5000)], lines: [line(2000), line(4000, 1, true)] }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 2000, totalCents: 4000 });
  });
});

describe("applyCoupon - maxDiscountCents", () => {
  it("caps a percent discount at maxDiscountCents", () => {
    // 50% of 10000 = 5000, capped at 2000
    const result = applyCoupon(input({ catalog: [percent("SAVE", 50, { maxDiscountCents: 2000 })] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 2000, totalCents: 8000 });
  });

  it("leaves the discount alone when it is below the cap", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 10, { maxDiscountCents: 2000 })] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("leaves the discount alone when it equals the cap", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 20, { maxDiscountCents: 2000 })] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 2000, totalCents: 8000 });
  });

  it("caps a fixed discount at maxDiscountCents", () => {
    const result = applyCoupon(input({ catalog: [fixed("SAVE", 3000, { maxDiscountCents: 1500 })] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1500, totalCents: 8500 });
  });
});

describe("applyCoupon - expiry", () => {
  it("accepts a coupon the day before it expires", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { expiresOn: "2026-06-16" })], today: "2026-06-15" }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("accepts a coupon on its expiry date because the date is inclusive", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { expiresOn: "2026-06-15" })], today: "2026-06-15" }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("rejects a coupon the day after it expires", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { expiresOn: "2026-06-14" })], today: "2026-06-15" }),
    );
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 10000 });
  });

  it("rejects an expired coupon across a year boundary", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { expiresOn: "2025-12-31" })], today: "2026-01-01" }),
    );
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 10000 });
  });

  it("reports expired before below_minimum when both apply", () => {
    const result = applyCoupon(
      input({
        catalog: [percent("SAVE", 10, { expiresOn: "2026-01-01", minSubtotalCents: 50000 })],
      }),
    );
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 10000 });
  });
});

describe("applyCoupon - below_minimum", () => {
  it("rejects a cart one cent under the minimum", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { minSubtotalCents: 10001 })] }),
    );
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 10000 });
  });

  it("accepts a cart exactly at the minimum", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { minSubtotalCents: 10000 })] }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("accepts a cart above the minimum", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10, { minSubtotalCents: 9999 })] }),
    );
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("reports the full subtotal as the total when below the minimum", () => {
    const result = applyCoupon(
      input({
        catalog: [fixed("SAVE", 500, { minSubtotalCents: 20000 })],
        lines: [line(3000), line(1500, 2, true)],
      }),
    );
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 6000 });
  });
});

describe("applyCoupon - not_stackable", () => {
  it("rejects a coupon when another code is already applied", () => {
    const result = applyCoupon(
      input({ catalog: [percent("SAVE", 10), percent("OTHER", 5)], appliedCodes: ["OTHER"] }),
    );
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 10000 });
  });

  it("rejects a coupon that is already applied", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 10)], appliedCodes: ["SAVE"] }));
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 10000 });
  });

  it("accepts a coupon when no codes are applied yet", () => {
    const result = applyCoupon(input({ catalog: [percent("SAVE", 10)], appliedCodes: [] }));
    expect(result).toEqual({ ok: true, code: "SAVE", discountCents: 1000, totalCents: 9000 });
  });

  it("reports unknown_code before not_stackable when the code is not in the catalog", () => {
    const result = applyCoupon(
      input({ typedCode: "NOPE", catalog: [percent("SAVE", 10)], appliedCodes: ["SAVE"] }),
    );
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 10000 });
  });
});

describe("applyCoupon - catalog lookup", () => {
  it("picks the coupon whose code matches among several", () => {
    const result = applyCoupon(
      input({
        typedCode: "FIXED5",
        catalog: [percent("SAVE", 10), fixed("FIXED5", 500), percent("BIG", 50)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "FIXED5", discountCents: 500, totalCents: 9500 });
  });

  it("returns the catalog code in the success result", () => {
    const result = applyCoupon(input({ typedCode: "SAVE", catalog: [percent("SAVE", 10)] }));
    expect(result.ok && result.code).toBe("SAVE");
  });
});
