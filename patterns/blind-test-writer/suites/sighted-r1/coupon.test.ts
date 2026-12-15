import { describe, it, expect } from "vitest";
import { applyCoupon } from "../../src/coupon";
import type { ApplyCouponInput, CartLine, Coupon } from "../../src/coupon";

const TRAIL15: Coupon = {
  code: "TRAIL15",
  kind: "percent",
  value: 15,
  minSubtotalCents: 25000,
  expiresOn: "2026-06-30",
  maxDiscountCents: 4000,
};

const line = (priceCents: number, qty = 1, onSale = false, sku = "sku"): CartLine => ({
  sku,
  priceCents,
  qty,
  onSale,
});

function input(overrides: Partial<ApplyCouponInput> = {}): ApplyCouponInput {
  return {
    typedCode: "TRAIL15",
    catalog: [TRAIL15],
    lines: [line(30000)],
    appliedCodes: [],
    today: "2026-06-01",
    ...overrides,
  };
}

const plain = (over: Partial<Coupon> = {}): Coupon => ({
  code: "PLAIN",
  kind: "percent",
  value: 10,
  minSubtotalCents: 0,
  expiresOn: "2026-12-31",
  ...over,
});

describe("C1 code lookup", () => {
  it("matches the typed code ignoring case and surrounding spaces", () => {
    const r = applyCoupon(input({ typedCode: " trail15 " }));
    expect(r.ok).toBe(true);
  });

  it("matches a mixed-case code without spaces", () => {
    const r = applyCoupon(input({ typedCode: "TrAiL15" }));
    expect(r.ok).toBe(true);
  });

  it("matches a lowercase code with leading spaces only", () => {
    const r = applyCoupon(input({ typedCode: "   trail15" }));
    expect(r.ok).toBe(true);
  });

  it("matches a code with trailing spaces only", () => {
    const r = applyCoupon(input({ typedCode: "TRAIL15   " }));
    expect(r.ok).toBe(true);
  });

  it("returns the catalog spelling of the code, not the typed one", () => {
    const r = applyCoupon(input({ typedCode: " trail15 " }));
    expect(r).toMatchObject({ ok: true, code: "TRAIL15" });
  });

  it("rejects a code that is not in the catalog with unknown_code", () => {
    const r = applyCoupon(input({ typedCode: "NOPE" }));
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("rejects an empty typed code with unknown_code", () => {
    const r = applyCoupon(input({ typedCode: "   " }));
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("rejects an empty catalog with unknown_code", () => {
    const r = applyCoupon(input({ catalog: [] }));
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("finds the right coupon among several in the catalog", () => {
    const other = plain({ code: "OTHER", value: 5 });
    const r = applyCoupon(input({ typedCode: "other", catalog: [TRAIL15, other] }));
    // 5% of 30000 = 1500
    expect(r).toEqual({ ok: true, code: "OTHER", discountCents: 1500, totalCents: 28500 });
  });
});

describe("C2 expiry", () => {
  it("accepts a coupon on its expiry day (inclusive)", () => {
    const r = applyCoupon(input({ today: "2026-06-30" }));
    expect(r.ok).toBe(true);
  });

  it("accepts a coupon the day before expiry", () => {
    const r = applyCoupon(input({ today: "2026-06-29" }));
    expect(r.ok).toBe(true);
  });

  it("rejects a coupon the day after expiry with expired", () => {
    const r = applyCoupon(input({ today: "2026-07-01" }));
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 30000 });
  });

  it("rejects a coupon expired in an earlier year", () => {
    const r = applyCoupon(input({ today: "2027-01-01" }));
    expect(r).toMatchObject({ ok: false, reason: "expired" });
  });
});

describe("C3 no stacking", () => {
  it("rejects when another coupon is already applied with not_stackable", () => {
    const r = applyCoupon(input({ appliedCodes: ["WELCOME"] }));
    expect(r).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 30000 });
  });

  it("rejects when the same code is already applied", () => {
    const r = applyCoupon(input({ appliedCodes: ["TRAIL15"] }));
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("accepts when appliedCodes is empty", () => {
    const r = applyCoupon(input({ appliedCodes: [] }));
    expect(r.ok).toBe(true);
  });
});

describe("C4 sale items are excluded", () => {
  it("computes a percent discount only on lines that are not on sale", () => {
    const r = applyCoupon(
      input({
        typedCode: "PLAIN",
        catalog: [plain({ value: 10 })],
        lines: [line(10000, 1, false), line(5000, 1, true)],
      }),
    );
    // eligible 10000, 10% = 1000; full subtotal 15000
    expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 1000, totalCents: 14000 });
  });

  it("multiplies price by quantity when summing the eligible subtotal", () => {
    const r = applyCoupon(
      input({
        typedCode: "PLAIN",
        catalog: [plain({ value: 10 })],
        lines: [line(1500, 4, false), line(2000, 3, true)],
      }),
    );
    // eligible 6000, 10% = 600; full 12000
    expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 600, totalCents: 11400 });
  });

  it("gives no discount when every line is on sale and the minimum is 0", () => {
    const r = applyCoupon(
      input({
        typedCode: "PLAIN",
        catalog: [plain({ value: 10 })],
        lines: [line(5000, 2, true)],
      }),
    );
    expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 0, totalCents: 10000 });
  });

  it("matches the worked example: tent not on sale, stove on sale", () => {
    const r = applyCoupon(
      input({
        typedCode: " trail15 ",
        lines: [line(30000, 1, false, "tent"), line(8000, 1, true, "stove")],
        today: "2026-06-30",
      }),
    );
    // 15% of 30000 = 4500, capped at 4000; total 38000 - 4000
    expect(r).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 34000 });
  });
});

describe("C5 minimum spend", () => {
  const minCoupon = plain({ code: "MIN", minSubtotalCents: 25000, value: 10 });

  it("accepts when the eligible subtotal equals the minimum (inclusive)", () => {
    const r = applyCoupon(
      input({ typedCode: "MIN", catalog: [minCoupon], lines: [line(25000)] }),
    );
    // 10% of 25000 = 2500
    expect(r).toEqual({ ok: true, code: "MIN", discountCents: 2500, totalCents: 22500 });
  });

  it("rejects when the eligible subtotal is one cent below the minimum", () => {
    const r = applyCoupon(
      input({ typedCode: "MIN", catalog: [minCoupon], lines: [line(24999)] }),
    );
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 24999 });
  });

  it("does not count sale items toward the minimum", () => {
    const r = applyCoupon(
      input({
        typedCode: "MIN",
        catalog: [minCoupon],
        lines: [line(20000, 1, false), line(10000, 1, true)],
      }),
    );
    // eligible 20000 < 25000 even though the full cart is 30000
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 30000 });
  });

  it("accepts when non-sale lines alone reach the minimum", () => {
    const r = applyCoupon(
      input({
        typedCode: "MIN",
        catalog: [minCoupon],
        lines: [line(12500, 2, false), line(10000, 1, true)],
      }),
    );
    // eligible 25000, 10% = 2500; full 35000
    expect(r).toEqual({ ok: true, code: "MIN", discountCents: 2500, totalCents: 32500 });
  });

  it("rejects an empty cart when the minimum is above zero", () => {
    const r = applyCoupon(input({ typedCode: "MIN", catalog: [minCoupon], lines: [] }));
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 0 });
  });
});

describe("C6 discount amount", () => {
  describe("percent", () => {
    it("rounds a half cent up (15% of 1010 = 151.5 gives 152)", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 15 })],
          lines: [line(1010)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 152, totalCents: 858 });
    });

    it("rounds a half cent up in another case (10% of 1005 = 100.5 gives 101)", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 10 })],
          lines: [line(1005)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 101, totalCents: 904 });
    });

    it("rounds below a half down to the nearest cent (15% of 1009 = 151.35 gives 151)", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 15 })],
          lines: [line(1009)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 151, totalCents: 858 });
    });

    it("rounds above a half up to the nearest cent (15% of 1011 = 151.65 gives 152)", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 15 })],
          lines: [line(1011)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 152, totalCents: 859 });
    });

    it("gives an exact discount when no rounding is needed", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 20 })],
          lines: [line(20000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 4000, totalCents: 16000 });
    });

    it("gives the whole subtotal for a 100 percent coupon", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 100 })],
          lines: [line(7000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 7000, totalCents: 0 });
    });
  });

  describe("fixed", () => {
    it("gives the fixed value when it is below the eligible subtotal", () => {
      const r = applyCoupon(
        input({
          typedCode: "FIX",
          catalog: [plain({ code: "FIX", kind: "fixed", value: 500 })],
          lines: [line(3000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "FIX", discountCents: 500, totalCents: 2500 });
    });

    it("gives exactly the subtotal when the fixed value equals it", () => {
      const r = applyCoupon(
        input({
          typedCode: "FIX",
          catalog: [plain({ code: "FIX", kind: "fixed", value: 3000 })],
          lines: [line(3000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "FIX", discountCents: 3000, totalCents: 0 });
    });

    it("never discounts more than the eligible subtotal", () => {
      const r = applyCoupon(
        input({
          typedCode: "FIX",
          catalog: [plain({ code: "FIX", kind: "fixed", value: 5000 })],
          lines: [line(3000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "FIX", discountCents: 3000, totalCents: 0 });
    });

    it("limits a fixed discount to the eligible subtotal, not the full subtotal", () => {
      const r = applyCoupon(
        input({
          typedCode: "FIX",
          catalog: [plain({ code: "FIX", kind: "fixed", value: 5000 })],
          lines: [line(3000, 1, false), line(7000, 1, true)],
        }),
      );
      // eligible 3000, so discount 3000; full 10000 - 3000
      expect(r).toEqual({ ok: true, code: "FIX", discountCents: 3000, totalCents: 7000 });
    });
  });

  describe("maxDiscountCents cap", () => {
    it("caps a percent discount that is above the cap", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 50, maxDiscountCents: 3000 })],
          lines: [line(10000)],
        }),
      );
      // 50% of 10000 = 5000, capped at 3000
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 3000, totalCents: 7000 });
    });

    it("leaves a percent discount equal to the cap unchanged", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 50, maxDiscountCents: 5000 })],
          lines: [line(10000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 5000, totalCents: 5000 });
    });

    it("leaves a percent discount below the cap unchanged", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 10, maxDiscountCents: 5000 })],
          lines: [line(10000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 1000, totalCents: 9000 });
    });

    it("caps a fixed discount that is above the cap", () => {
      const r = applyCoupon(
        input({
          typedCode: "FIX",
          catalog: [plain({ code: "FIX", kind: "fixed", value: 2000, maxDiscountCents: 1500 })],
          lines: [line(10000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "FIX", discountCents: 1500, totalCents: 8500 });
    });

    it("applies no cap when maxDiscountCents is not set", () => {
      const r = applyCoupon(
        input({
          typedCode: "PLAIN",
          catalog: [plain({ value: 50 })],
          lines: [line(10000)],
        }),
      );
      expect(r).toEqual({ ok: true, code: "PLAIN", discountCents: 5000, totalCents: 5000 });
    });
  });
});

describe("C7 result shape", () => {
  it("returns code, discountCents and totalCents on success", () => {
    const r = applyCoupon(input({ lines: [line(30000)] }));
    // 15% of 30000 = 4500, capped at 4000
    expect(r).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 26000 });
  });

  it("includes sale items in totalCents on success", () => {
    const r = applyCoupon(
      input({ lines: [line(30000, 1, false), line(8000, 2, true)] }),
    );
    // full subtotal 46000, discount 4000
    expect(r).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 42000 });
  });

  it("reports discountCents 0 and the full subtotal on failure, sale items included", () => {
    const r = applyCoupon(
      input({
        typedCode: "NOPE",
        lines: [line(10000, 1, false), line(5000, 1, true)],
      }),
    );
    expect(r).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 15000 });
  });

  it("reports the full subtotal on a not_stackable failure", () => {
    const r = applyCoupon(
      input({
        appliedCodes: ["X"],
        lines: [line(2500, 2, false), line(1000, 3, true)],
      }),
    );
    expect(r).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 8000 });
  });

  it("reports the full subtotal on an expired failure", () => {
    const r = applyCoupon(
      input({
        today: "2026-07-01",
        lines: [line(2500, 2, false), line(1000, 3, true)],
      }),
    );
    expect(r).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 8000 });
  });
});

describe("C8 check order", () => {
  it("reports unknown_code before not_stackable", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", appliedCodes: ["X"] }));
    expect(r).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports unknown_code before expired", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", today: "2030-01-01" }));
    expect(r).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports unknown_code before below_minimum", () => {
    const r = applyCoupon(input({ typedCode: "NOPE", lines: [line(100)] }));
    expect(r).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports not_stackable before expired", () => {
    const r = applyCoupon(input({ appliedCodes: ["X"], today: "2030-01-01" }));
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports not_stackable before below_minimum", () => {
    const r = applyCoupon(input({ appliedCodes: ["X"], lines: [line(100)] }));
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports expired before below_minimum", () => {
    const r = applyCoupon(input({ today: "2030-01-01", lines: [line(100)] }));
    expect(r).toMatchObject({ ok: false, reason: "expired" });
  });

  it("reports not_stackable first when stacking, expiry and minimum all fail", () => {
    const r = applyCoupon(
      input({ appliedCodes: ["X"], today: "2030-01-01", lines: [line(100)] }),
    );
    expect(r).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports below_minimum when it is the only failing check", () => {
    const r = applyCoupon(input({ lines: [line(100)] }));
    expect(r).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 100 });
  });
});
