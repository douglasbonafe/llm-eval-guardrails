import { describe, it, expect } from "vitest";
import { applyCoupon } from "../../src/coupon";
import type { ApplyCouponInput, CartLine, Coupon } from "../../src/coupon";

const tent: CartLine = { sku: "tent", priceCents: 30000, qty: 1, onSale: false };
const stove: CartLine = { sku: "stove", priceCents: 8000, qty: 1, onSale: true };

const trail15: Coupon = {
  code: "TRAIL15",
  kind: "percent",
  value: 15,
  minSubtotalCents: 25000,
  expiresOn: "2026-06-30",
  maxDiscountCents: 4000,
};

function input(over: Partial<ApplyCouponInput> = {}): ApplyCouponInput {
  return {
    typedCode: "TRAIL15",
    catalog: [trail15],
    lines: [tent, stove],
    appliedCodes: [],
    today: "2026-06-30",
    ...over,
  };
}

function coupon(over: Partial<Coupon> = {}): Coupon {
  return {
    code: "TEST",
    kind: "percent",
    value: 10,
    minSubtotalCents: 0,
    expiresOn: "2026-12-31",
    ...over,
  };
}

function line(priceCents: number, qty = 1, onSale = false): CartLine {
  return { sku: "x", priceCents, qty, onSale };
}

describe("C1 code lookup", () => {
  it("matches ignoring case and surrounding spaces and returns the catalog spelling", () => {
    expect(applyCoupon(input({ typedCode: " trail15 " }))).toEqual({
      ok: true,
      code: "TRAIL15",
      discountCents: 4000,
      totalCents: 34000,
    });
  });

  it("matches a mixed-case typed code", () => {
    const r = applyCoupon(input({ typedCode: "Trail15" }));
    expect(r.ok).toBe(true);
  });

  it("returns the catalog spelling when the catalog code is lowercase-mixed", () => {
    const r = applyCoupon(
      input({
        typedCode: "SUMMER",
        catalog: [coupon({ code: "Summer" })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "Summer", discountCents: 3000, totalCents: 35000 });
  });

  it("rejects an unknown code with full subtotal as total", () => {
    expect(applyCoupon(input({ typedCode: "NOPE" }))).toEqual({
      ok: false,
      reason: "unknown_code",
      discountCents: 0,
      totalCents: 38000,
    });
  });

  it("rejects when the catalog is empty", () => {
    expect(applyCoupon(input({ catalog: [] }))).toEqual({
      ok: false,
      reason: "unknown_code",
      discountCents: 0,
      totalCents: 38000,
    });
  });
});

describe("C2 expiry", () => {
  it("is valid on the expiry day (inclusive)", () => {
    const r = applyCoupon(input({ today: "2026-06-30" }));
    expect(r.ok).toBe(true);
  });

  it("is valid before the expiry day", () => {
    const r = applyCoupon(input({ today: "2026-06-29" }));
    expect(r.ok).toBe(true);
  });

  it("is expired the day after expiresOn", () => {
    expect(applyCoupon(input({ today: "2026-07-01" }))).toEqual({
      ok: false,
      reason: "expired",
      discountCents: 0,
      totalCents: 38000,
    });
  });
});

describe("C3 no stacking", () => {
  it("rejects when another code is already applied", () => {
    expect(applyCoupon(input({ appliedCodes: ["WELCOME"] }))).toEqual({
      ok: false,
      reason: "not_stackable",
      discountCents: 0,
      totalCents: 38000,
    });
  });

  it("accepts when appliedCodes is empty", () => {
    expect(applyCoupon(input({ appliedCodes: [] })).ok).toBe(true);
  });
});

describe("C4 sale items excluded", () => {
  it("computes the discount only on the non-sale subtotal", () => {
    // eligible 30000, 10% = 3000, total 38000 - 3000
    const r = applyCoupon(
      input({ typedCode: "TEST", catalog: [coupon()], lines: [tent, stove] }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 35000 });
  });

  it("gives zero eligible subtotal when every line is on sale", () => {
    // eligible 0, min 0 -> ok, discount 0
    const r = applyCoupon(
      input({ typedCode: "TEST", catalog: [coupon()], lines: [stove] }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 0, totalCents: 8000 });
  });

  it("multiplies price by quantity for eligible lines", () => {
    // 1500 x 3 = 4500, 10% = 450
    const r = applyCoupon(
      input({ typedCode: "TEST", catalog: [coupon()], lines: [line(1500, 3)] }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 450, totalCents: 4050 });
  });

  it("sums several eligible lines", () => {
    // 1000 + 2 x 2000 = 5000, 10% = 500
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon()],
        lines: [line(1000), line(2000, 2)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 500, totalCents: 4500 });
  });
});

describe("C5 minimum spend", () => {
  it("accepts when eligible subtotal equals the minimum (inclusive)", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ minSubtotalCents: 30000 })],
        lines: [tent, stove],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 35000 });
  });

  it("rejects when eligible subtotal is one cent below the minimum", () => {
    expect(
      applyCoupon(
        input({
          typedCode: "TEST",
          catalog: [coupon({ minSubtotalCents: 30001 })],
          lines: [tent, stove],
        }),
      ),
    ).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 38000 });
  });

  it("does not count sale items toward the minimum", () => {
    // full subtotal 28000 but eligible 20000 < 25000
    expect(
      applyCoupon(
        input({
          lines: [line(20000), stove],
        }),
      ),
    ).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 28000 });
  });
});

describe("C6 discount amount", () => {
  it("percent rounds a half up (15% of 1010 = 151.5 -> 152)", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ value: 15 })],
        lines: [line(1010)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 152, totalCents: 858 });
  });

  it("percent rounds a half up (10% of 1005 = 100.5 -> 101)", () => {
    const r = applyCoupon(
      input({ typedCode: "TEST", catalog: [coupon()], lines: [line(1005)] }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 101, totalCents: 904 });
  });

  it("percent rounds down below a half (10% of 1004 = 100.4 -> 100)", () => {
    const r = applyCoupon(
      input({ typedCode: "TEST", catalog: [coupon()], lines: [line(1004)] }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 100, totalCents: 904 });
  });

  it("percent rounds up above a half (15% of 1013 = 151.95 -> 152)", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ value: 15 })],
        lines: [line(1013)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 152, totalCents: 861 });
  });

  it("percent rounds down just under a half (15% of 1009 = 151.35 -> 151)", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ value: 15 })],
        lines: [line(1009)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 151, totalCents: 858 });
  });

  it("percent 100 discounts the whole eligible subtotal", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ value: 100 })],
        lines: [tent, stove],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 30000, totalCents: 8000 });
  });

  it("fixed discount gives the fixed value", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ kind: "fixed", value: 500 })],
        lines: [tent, stove],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 500, totalCents: 37500 });
  });

  it("fixed discount is limited to the eligible subtotal", () => {
    // eligible 3000, full 5000, discount 3000, total 2000
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ kind: "fixed", value: 5000 })],
        lines: [line(3000), line(2000, 1, true)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 2000 });
  });

  it("fixed discount equal to the eligible subtotal is allowed", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ kind: "fixed", value: 3000 })],
        lines: [line(3000)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 0 });
  });

  it("caps a percent discount at maxDiscountCents", () => {
    const r = applyCoupon(input());
    expect(r).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 34000 });
  });

  it("does not change a percent discount below the cap", () => {
    // 10% of 30000 = 3000 < 4000
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ maxDiscountCents: 4000 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 35000 });
  });

  it("leaves a discount equal to the cap unchanged", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ maxDiscountCents: 3000 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 3000, totalCents: 35000 });
  });

  it("caps a fixed discount at maxDiscountCents", () => {
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ kind: "fixed", value: 2000, maxDiscountCents: 1500 })],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 1500, totalCents: 36500 });
  });

  it("applies the cap after limiting a fixed discount to the eligible subtotal", () => {
    // eligible 3000, fixed 5000 -> 3000, cap 2500 -> 2500
    const r = applyCoupon(
      input({
        typedCode: "TEST",
        catalog: [coupon({ kind: "fixed", value: 5000, maxDiscountCents: 2500 })],
        lines: [line(3000)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "TEST", discountCents: 2500, totalCents: 500 });
  });
});

describe("C7 result", () => {
  it("returns the full cart subtotal minus the discount as total, sale items included", () => {
    const r = applyCoupon(input());
    expect(r).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 34000 });
  });

  it("returns zero discount and full subtotal on failure", () => {
    expect(applyCoupon(input({ today: "2027-01-01" }))).toEqual({
      ok: false,
      reason: "expired",
      discountCents: 0,
      totalCents: 38000,
    });
  });

  it("computes the full subtotal using quantities on failure", () => {
    // 1000 x 2 + 500 x 3 (sale) = 3500
    expect(
      applyCoupon(
        input({
          typedCode: "NOPE",
          lines: [line(1000, 2), line(500, 3, true)],
        }),
      ),
    ).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 3500 });
  });
});

describe("C8 check order", () => {
  it("reports unknown_code before not_stackable", () => {
    expect(applyCoupon(input({ typedCode: "NOPE", appliedCodes: ["A"] }))).toEqual({
      ok: false,
      reason: "unknown_code",
      discountCents: 0,
      totalCents: 38000,
    });
  });

  it("reports unknown_code before expired", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", today: "2030-01-01" }));
    expect(r).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports not_stackable before expired", () => {
    const r = applyCoupon(input({ appliedCodes: ["A"], today: "2030-01-01" }));
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports not_stackable before below_minimum", () => {
    const r = applyCoupon(input({ appliedCodes: ["A"], lines: [line(100)] }));
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports expired before below_minimum", () => {
    const r = applyCoupon(input({ today: "2030-01-01", lines: [line(100)] }));
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 100 });
  });

  it("reports below_minimum when it is the only failure", () => {
    const r = applyCoupon(input({ lines: [line(100)] }));
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 100 });
  });
});
