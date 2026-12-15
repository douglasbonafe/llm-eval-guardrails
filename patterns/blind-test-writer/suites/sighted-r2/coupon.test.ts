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

function line(priceCents: number, qty = 1, onSale = false, sku = "sku"): CartLine {
  return { sku, priceCents, qty, onSale };
}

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

function simple(overrides: Partial<Coupon>): Coupon {
  return {
    code: "SIMPLE",
    kind: "percent",
    value: 10,
    minSubtotalCents: 0,
    expiresOn: "2030-01-01",
    ...overrides,
  };
}

describe("spec example", () => {
  it("applies TRAIL15 typed with spaces and lowercase on the expiry day, capped at 4000", () => {
    const result = applyCoupon(
      input({
        typedCode: " trail15 ",
        lines: [line(30000, 1, false, "tent"), line(8000, 1, true, "stove")],
        today: "2026-06-30",
      }),
    );
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 34000 });
  });
});

describe("C1 code lookup", () => {
  it("matches the exact code", () => {
    const result = applyCoupon(input());
    expect(result.ok).toBe(true);
  });

  it("matches ignoring case", () => {
    const result = applyCoupon(input({ typedCode: "TrAiL15" }));
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 26000 });
  });

  it("matches ignoring leading and trailing spaces", () => {
    const result = applyCoupon(input({ typedCode: "   TRAIL15   " }));
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 26000 });
  });

  it("returns the catalog spelling of the code, not the typed one", () => {
    const result = applyCoupon(
      input({ typedCode: "summer", catalog: [simple({ code: "Summer" })], lines: [line(10000)] }),
    );
    expect(result).toEqual({ ok: true, code: "Summer", discountCents: 1000, totalCents: 9000 });
  });

  it("rejects a code that is not in the catalog as unknown_code", () => {
    const result = applyCoupon(input({ typedCode: "NOPE" }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("rejects any code when the catalog is empty", () => {
    const result = applyCoupon(input({ catalog: [] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("rejects an empty typed code as unknown_code", () => {
    const result = applyCoupon(input({ typedCode: "   " }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 30000 });
  });

  it("picks the matching coupon among several in the catalog", () => {
    const result = applyCoupon(
      input({
        typedCode: "b",
        catalog: [simple({ code: "A", value: 10 }), simple({ code: "B", value: 20 })],
        lines: [line(10000)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "B", discountCents: 2000, totalCents: 8000 });
  });
});

describe("C2 expiry", () => {
  it("is valid on the expiry day (inclusive)", () => {
    const result = applyCoupon(input({ today: "2026-06-30" }));
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 26000 });
  });

  it("is valid before the expiry day", () => {
    const result = applyCoupon(input({ today: "2026-06-29" }));
    expect(result.ok).toBe(true);
  });

  it("is expired the day after the expiry day", () => {
    const result = applyCoupon(input({ today: "2026-07-01" }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 30000 });
  });

  it("is expired across a year boundary", () => {
    const result = applyCoupon(input({ today: "2027-01-01" }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 30000 });
  });
});

describe("C3 no stacking", () => {
  it("rejects when one code is already applied", () => {
    const result = applyCoupon(input({ appliedCodes: ["OTHER"] }));
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 30000 });
  });

  it("rejects when several codes are already applied", () => {
    const result = applyCoupon(input({ appliedCodes: ["A", "B"] }));
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 30000 });
  });

  it("accepts when no code is applied", () => {
    const result = applyCoupon(input({ appliedCodes: [] }));
    expect(result.ok).toBe(true);
  });
});

describe("C4 sale items are excluded", () => {
  it("computes the percent discount only on non-sale lines", () => {
    const result = applyCoupon(
      input({
        catalog: [simple({ code: "TEN", value: 10 })],
        typedCode: "TEN",
        lines: [line(20000, 1, false), line(10000, 1, true)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "TEN", discountCents: 2000, totalCents: 28000 });
  });

  it("multiplies price by qty when computing the eligible subtotal", () => {
    const result = applyCoupon(
      input({
        catalog: [simple({ code: "TEN", value: 10 })],
        typedCode: "TEN",
        lines: [line(1000, 3, false), line(5000, 2, true)],
      }),
    );
    // eligible 3000, 10% = 300; full subtotal 13000
    expect(result).toEqual({ ok: true, code: "TEN", discountCents: 300, totalCents: 12700 });
  });

  it("gives no discount when every line is on sale and the minimum is 0", () => {
    const result = applyCoupon(
      input({
        catalog: [simple({ code: "TEN", value: 10 })],
        typedCode: "TEN",
        lines: [line(5000, 1, true), line(2000, 2, true)],
      }),
    );
    expect(result).toEqual({ ok: true, code: "TEN", discountCents: 0, totalCents: 9000 });
  });
});

describe("C5 minimum spend", () => {
  it("accepts when the eligible subtotal equals the minimum (inclusive)", () => {
    const result = applyCoupon(input({ lines: [line(25000)] }));
    // 15% of 25000 = 3750, below the cap of 4000
    expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 3750, totalCents: 21250 });
  });

  it("rejects when the eligible subtotal is one cent below the minimum", () => {
    const result = applyCoupon(input({ lines: [line(24999)] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 24999 });
  });

  it("does not count sale items toward the minimum", () => {
    const result = applyCoupon(input({ lines: [line(20000, 1, false), line(10000, 1, true)] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 30000 });
  });

  it("counts qty toward the minimum", () => {
    const result = applyCoupon(input({ lines: [line(12500, 2, false)] }));
    expect(result.ok).toBe(true);
  });

  it("rejects an empty cart when the minimum is above 0", () => {
    const result = applyCoupon(input({ lines: [] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 0 });
  });
});

describe("C6 discount amount", () => {
  describe("percent", () => {
    it("takes value percent of the eligible subtotal", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "P", value: 20 })], typedCode: "P", lines: [line(5000)] }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 1000, totalCents: 4000 });
    });

    it("rounds a half up (100.5 becomes 101)", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "P", value: 10 })], typedCode: "P", lines: [line(1005)] }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 101, totalCents: 904 });
    });

    it("rounds a half up (50.5 becomes 51)", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "P", value: 50 })], typedCode: "P", lines: [line(101)] }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 51, totalCents: 50 });
    });

    it("rounds below a half down (100.4 becomes 100)", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "P", value: 10 })], typedCode: "P", lines: [line(1004)] }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 100, totalCents: 904 });
    });

    it("rounds above a half up (100.6 becomes 101)", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "P", value: 10 })], typedCode: "P", lines: [line(1006)] }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 101, totalCents: 905 });
    });

    it("gives the whole eligible subtotal at 100 percent", () => {
      const result = applyCoupon(
        input({ catalog: [simple({ code: "ALL", value: 100 })], typedCode: "ALL", lines: [line(4000)] }),
      );
      expect(result).toEqual({ ok: true, code: "ALL", discountCents: 4000, totalCents: 0 });
    });
  });

  describe("fixed", () => {
    it("takes value cents when it is below the eligible subtotal", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "F", kind: "fixed", value: 2000 })],
          typedCode: "F",
          lines: [line(10000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "F", discountCents: 2000, totalCents: 8000 });
    });

    it("gives exactly the eligible subtotal when value equals it", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "F", kind: "fixed", value: 3000 })],
          typedCode: "F",
          lines: [line(3000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "F", discountCents: 3000, totalCents: 0 });
    });

    it("never exceeds the eligible subtotal", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "F", kind: "fixed", value: 5000 })],
          typedCode: "F",
          lines: [line(3000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "F", discountCents: 3000, totalCents: 0 });
    });

    it("limits to the eligible subtotal, not the full subtotal, when sale items exist", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "F", kind: "fixed", value: 5000 })],
          typedCode: "F",
          lines: [line(3000, 1, false), line(2000, 1, true)],
        }),
      );
      // discount 3000 (eligible), total = 5000 - 3000
      expect(result).toEqual({ ok: true, code: "F", discountCents: 3000, totalCents: 2000 });
    });
  });

  describe("maxDiscountCents cap", () => {
    it("caps a percent discount", () => {
      const result = applyCoupon(input({ lines: [line(40000)] }));
      // 15% of 40000 = 6000, capped to 4000
      expect(result).toEqual({ ok: true, code: "TRAIL15", discountCents: 4000, totalCents: 36000 });
    });

    it("caps a fixed discount", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "F", kind: "fixed", value: 3000, maxDiscountCents: 1000 })],
          typedCode: "F",
          lines: [line(10000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "F", discountCents: 1000, totalCents: 9000 });
    });

    it("does not change a discount that is below the cap", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "P", value: 10, maxDiscountCents: 5000 })],
          typedCode: "P",
          lines: [line(10000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 1000, totalCents: 9000 });
    });

    it("keeps a discount that equals the cap", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "P", value: 10, maxDiscountCents: 1000 })],
          typedCode: "P",
          lines: [line(10000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 1000, totalCents: 9000 });
    });

    it("applies no cap when maxDiscountCents is not set", () => {
      const result = applyCoupon(
        input({
          catalog: [simple({ code: "P", value: 50 })],
          typedCode: "P",
          lines: [line(100000)],
        }),
      );
      expect(result).toEqual({ ok: true, code: "P", discountCents: 50000, totalCents: 50000 });
    });
  });
});

describe("C7 result shape", () => {
  it("subtracts the discount from the full subtotal including sale items", () => {
    const result = applyCoupon(
      input({
        catalog: [simple({ code: "TEN", value: 10 })],
        typedCode: "TEN",
        lines: [line(10000, 1, false), line(4000, 2, true)],
      }),
    );
    // full 18000, eligible 10000, discount 1000
    expect(result).toEqual({ ok: true, code: "TEN", discountCents: 1000, totalCents: 17000 });
  });

  it("returns discountCents 0 and the full subtotal on unknown_code", () => {
    const result = applyCoupon(input({ typedCode: "X", lines: [line(10000), line(500, 2, true)] }));
    expect(result).toEqual({ ok: false, reason: "unknown_code", discountCents: 0, totalCents: 11000 });
  });

  it("returns discountCents 0 and the full subtotal on expired", () => {
    const result = applyCoupon(input({ today: "2026-07-01", lines: [line(30000), line(500, 2, true)] }));
    expect(result).toEqual({ ok: false, reason: "expired", discountCents: 0, totalCents: 31000 });
  });

  it("returns discountCents 0 and the full subtotal on not_stackable", () => {
    const result = applyCoupon(input({ appliedCodes: ["X"], lines: [line(30000), line(500, 2, true)] }));
    expect(result).toEqual({ ok: false, reason: "not_stackable", discountCents: 0, totalCents: 31000 });
  });

  it("returns discountCents 0 and the full subtotal (sale included) on below_minimum", () => {
    const result = applyCoupon(input({ lines: [line(10000), line(20000, 1, true)] }));
    expect(result).toEqual({ ok: false, reason: "below_minimum", discountCents: 0, totalCents: 30000 });
  });
});

describe("C8 check order", () => {
  it("reports unknown_code before not_stackable", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", appliedCodes: ["X"] }));
    expect(result).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports unknown_code before below_minimum", () => {
    const result = applyCoupon(input({ typedCode: "NOPE", lines: [line(100)] }));
    expect(result).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports not_stackable before expired", () => {
    const result = applyCoupon(input({ appliedCodes: ["X"], today: "2026-07-01" }));
    expect(result).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports not_stackable before below_minimum", () => {
    const result = applyCoupon(input({ appliedCodes: ["X"], lines: [line(100)] }));
    expect(result).toMatchObject({ ok: false, reason: "not_stackable" });
  });

  it("reports expired before below_minimum", () => {
    const result = applyCoupon(input({ today: "2026-07-01", lines: [line(100)] }));
    expect(result).toMatchObject({ ok: false, reason: "expired" });
  });

  it("reports unknown_code when all four checks would fail", () => {
    const result = applyCoupon(
      input({ typedCode: "NOPE", appliedCodes: ["X"], today: "2026-07-01", lines: [line(100)] }),
    );
    expect(result).toMatchObject({ ok: false, reason: "unknown_code" });
  });

  it("reports not_stackable when not_stackable, expired and below_minimum all apply", () => {
    const result = applyCoupon(input({ appliedCodes: ["X"], today: "2026-07-01", lines: [line(100)] }));
    expect(result).toMatchObject({ ok: false, reason: "not_stackable" });
  });
});
