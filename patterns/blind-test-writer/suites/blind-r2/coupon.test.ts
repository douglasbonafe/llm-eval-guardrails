import { describe, it, expect } from "vitest";
import { applyCoupon } from "../../src/coupon";
import type { ApplyCouponInput, CartLine, Coupon } from "../../src/coupon";

const line = (sku: string, priceCents: number, qty: number, onSale = false): CartLine => ({
  sku,
  priceCents,
  qty,
  onSale,
});

const TRAIL15: Coupon = {
  code: "TRAIL15",
  kind: "percent",
  value: 15,
  minSubtotalCents: 25000,
  expiresOn: "2026-06-30",
  maxDiscountCents: 4000,
};

const percentCoupon = (value: number, extra: Partial<Coupon> = {}): Coupon => ({
  code: "PCT",
  kind: "percent",
  value,
  minSubtotalCents: 0,
  expiresOn: "2026-12-31",
  ...extra,
});

const fixedCoupon = (value: number, extra: Partial<Coupon> = {}): Coupon => ({
  code: "FIX",
  kind: "fixed",
  value,
  minSubtotalCents: 0,
  expiresOn: "2026-12-31",
  ...extra,
});

const input = (over: Partial<ApplyCouponInput>): ApplyCouponInput => ({
  typedCode: "TRAIL15",
  catalog: [TRAIL15],
  lines: [line("tent", 30000, 1)],
  appliedCodes: [],
  today: "2026-06-01",
  ...over,
});

describe("example from the spec", () => {
  it("applies TRAIL15 typed with spaces and lowercase on the expiry day, capped at 4000", () => {
    const result = applyCoupon(
      input({
        typedCode: " trail15 ",
        lines: [line("tent", 30000, 1), line("stove", 8000, 1, true)],
        today: "2026-06-30",
      }),
    );
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 34000 });
  });
});

describe("C1 code lookup", () => {
  it("matches ignoring case", () => {
    const result = applyCoupon(input({ typedCode: "TrAiL15" }));
    expect(result.ok).toBe(true);
  });

  it("matches ignoring leading and trailing spaces", () => {
    const result = applyCoupon(input({ typedCode: "   TRAIL15   " }));
    expect(result.ok).toBe(true);
  });

  it("returns unknown_code when no catalog code matches", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", lines: [line("a", 10000, 2)] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 20000 });
  });

  it("returns unknown_code for an empty catalog", () => {
    const result = applyCoupon(input({ catalog: [] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("does not match a code with inner spaces", () => {
    const result = applyCoupon(input({ typedCode: "TRAIL 15" }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });
});

describe("C2 expiry", () => {
  it("is valid on the expiresOn day (inclusive)", () => {
    const result = applyCoupon(input({ today: "2026-06-30" }));
    expect(result.ok).toBe(true);
  });

  it("is expired the day after expiresOn", () => {
    const result = applyCoupon(input({ today: "2026-07-01" }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 30000 });
  });

  it("is expired across a year boundary", () => {
    const coupon = percentCoupon(10, { code: "NY", expiresOn: "2026-12-31" });
    const result = applyCoupon(input({ typedCode: "NY", catalog: [coupon], today: "2027-01-01" }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 30000 });
  });

  it("is valid the day before expiresOn", () => {
    const result = applyCoupon(input({ today: "2026-06-29" }));
    expect(result.ok).toBe(true);
  });
});

describe("C3 no stacking", () => {
  it("returns not_stackable when another coupon is already applied", () => {
    const result = applyCoupon(input({ appliedCodes: ["WELCOME5"] }));
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 30000 });
  });

  it("allows the coupon when appliedCodes is empty", () => {
    const result = applyCoupon(input({ appliedCodes: [] }));
    expect(result.ok).toBe(true);
  });
});

describe("C4 sale items are excluded", () => {
  it("computes a percent discount only on non-sale lines", () => {
    const result = applyCoupon(
      input({
        typedCode: "PCT",
        catalog: [percentCoupon(10)],
        lines: [line("boots", 2000, 1), line("stove", 1000, 1, true)],
      }),
    );
    // eligible 2000, 10% = 200, full subtotal 3000
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 200, totalCents: 2800 });
  });

  it("multiplies price by quantity for eligible lines", () => {
    const result = applyCoupon(
      input({
        typedCode: "PCT",
        catalog: [percentCoupon(10)],
        lines: [line("socks", 1500, 4)],
      }),
    );
    // eligible 6000, 10% = 600
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 600, totalCents: 5400 });
  });

  it("multiplies price by quantity for sale lines in the full subtotal", () => {
    const result = applyCoupon(
      input({
        typedCode: "PCT",
        catalog: [percentCoupon(10)],
        lines: [line("boots", 2000, 1), line("gloves", 500, 3, true)],
      }),
    );
    // eligible 2000, discount 200, full subtotal 2000 + 1500 = 3500
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 200, totalCents: 3300 });
  });

  it("gives a zero eligible subtotal when every line is on sale (fixed discount is 0)", () => {
    const result = applyCoupon(
      input({
        typedCode: "FIX",
        catalog: [fixedCoupon(500)],
        lines: [line("stove", 4000, 1, true)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 0, totalCents: 4000 });
  });
});

describe("C5 minimum spend", () => {
  it("accepts an eligible subtotal exactly equal to the minimum (inclusive)", () => {
    const result = applyCoupon(input({ lines: [line("tent", 25000, 1)] }));
    // 15% of 25000 = 3750, below the 4000 cap
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 3750, totalCents: 21250 });
  });

  it("rejects an eligible subtotal one cent below the minimum", () => {
    const result = applyCoupon(input({ lines: [line("tent", 24999, 1)] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 24999 });
  });

  it("does not count sale items toward the minimum", () => {
    const result = applyCoupon(
      input({ lines: [line("tent", 20000, 1), line("stove", 10000, 1, true)] }),
    );
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 30000 });
  });

  it("counts price times quantity toward the minimum", () => {
    const result = applyCoupon(input({ lines: [line("mat", 5000, 5)] }));
    // eligible 25000 meets the minimum; 15% = 3750
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 3750, totalCents: 21250 });
  });
});

describe("C6 discount amount", () => {
  it("rounds a percent discount down below a half cent", () => {
    const result = applyCoupon(
      input({ typedCode: "PCT", catalog: [percentCoupon(10)], lines: [line("a", 1004, 1)] }),
    );
    // 100.4 -> 100
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 100, totalCents: 904 });
  });

  it("rounds a percent discount half up", () => {
    const result = applyCoupon(
      input({ typedCode: "PCT", catalog: [percentCoupon(10)], lines: [line("a", 1005, 1)] }),
    );
    // 100.5 -> 101
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 101, totalCents: 904 });
  });

  it("rounds a percent discount up above a half cent", () => {
    const result = applyCoupon(
      input({ typedCode: "PCT", catalog: [percentCoupon(10)], lines: [line("a", 1006, 1)] }),
    );
    // 100.6 -> 101
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 101, totalCents: 905 });
  });

  it("rounds another half case up (15 percent of 1010 is 151.5)", () => {
    const result = applyCoupon(
      input({ typedCode: "PCT", catalog: [percentCoupon(15)], lines: [line("a", 1010, 1)] }),
    );
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 152, totalCents: 858 });
  });

  it("gives the full eligible subtotal for 100 percent", () => {
    const result = applyCoupon(
      input({
        typedCode: "PCT",
        catalog: [percentCoupon(100)],
        lines: [line("a", 5000, 1), line("b", 1000, 1, true)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 5000, totalCents: 1000 });
  });

  it("applies a fixed discount of value cents", () => {
    const result = applyCoupon(
      input({ typedCode: "FIX", catalog: [fixedCoupon(500)], lines: [line("a", 2000, 1)] }),
    );
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 500, totalCents: 1500 });
  });

  it("never lets a fixed discount exceed the eligible subtotal", () => {
    const result = applyCoupon(
      input({ typedCode: "FIX", catalog: [fixedCoupon(5000)], lines: [line("a", 3000, 1)] }),
    );
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 3000, totalCents: 0 });
  });

  it("limits a fixed discount to the eligible subtotal, not the full subtotal", () => {
    const result = applyCoupon(
      input({
        typedCode: "FIX",
        catalog: [fixedCoupon(4000)],
        lines: [line("a", 3000, 1), line("b", 2000, 1, true)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 3000, totalCents: 2000 });
  });

  it("caps a fixed discount at maxDiscountCents", () => {
    const result = applyCoupon(
      input({
        typedCode: "FIX",
        catalog: [fixedCoupon(2000, { maxDiscountCents: 1500 })],
        lines: [line("a", 10000, 1)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 1500, totalCents: 8500 });
  });

  it("caps a percent discount at maxDiscountCents", () => {
    const result = applyCoupon(input({ lines: [line("tent", 30000, 1)] }));
    // 15% of 30000 = 4500, capped at 4000
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 26000 });
  });

  it("does not change a percent discount that is below the cap", () => {
    const result = applyCoupon(
      input({
        typedCode: "PCT",
        catalog: [percentCoupon(10, { maxDiscountCents: 4000 })],
        lines: [line("a", 10000, 1)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 1000, totalCents: 9000 });
  });

  it("applies no cap when maxDiscountCents is not set", () => {
    const result = applyCoupon(
      input({ typedCode: "PCT", catalog: [percentCoupon(50)], lines: [line("a", 100000, 1)] }),
    );
    expect(result).toEqual({ ok: true, code: "PCT", discountCents: 50000, totalCents: 50000 });
  });
});

describe("C7 result shape", () => {
  it("returns the catalog spelling of the code, not the typed one", () => {
    const result = applyCoupon(input({ typedCode: "  trail15" }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.code).toBe("TRAIL15");
    }
  });

  it("subtracts the discount from the full cart subtotal including sale items", () => {
    const result = applyCoupon(
      input({
        typedCode: "FIX",
        catalog: [fixedCoupon(1000)],
        lines: [line("a", 5000, 1), line("b", 2500, 2, true)],
      }),
    );
    // full subtotal 5000 + 5000 = 10000
    expect(result).toEqual({ ok: true, code: "FIX", discountCents: 1000, totalCents: 9000 });
  });

  it("returns discountCents 0 and the full subtotal on failure", () => {
    const result = applyCoupon(
      input({ today: "2026-07-01", lines: [line("a", 7000, 1), line("b", 1000, 3, true)] }),
    );
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 10000 });
  });
});

describe("C8 check order", () => {
  it("reports unknown_code before not_stackable", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", appliedCodes: ["OTHER"] }));
    expect(result).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports unknown_code before expired and below_minimum", () => {
    const result = applyCoupon(
      input({ typedCode: "NOPE", today: "2027-01-01", lines: [line("a", 100, 1)] }),
    );
    expect(result).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports not_stackable before expired", () => {
    const result = applyCoupon(input({ appliedCodes: ["OTHER"], today: "2026-07-01" }));
    expect(result).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports not_stackable before below_minimum", () => {
    const result = applyCoupon(input({ appliedCodes: ["OTHER"], lines: [line("a", 100, 1)] }));
    expect(result).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports expired before below_minimum", () => {
    const result = applyCoupon(input({ today: "2026-07-01", lines: [line("a", 100, 1)] }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 100 });
  });

  it("reports below_minimum when it is the only failing check", () => {
    const result = applyCoupon(input({ lines: [line("a", 100, 1)] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 100 });
  });
});
