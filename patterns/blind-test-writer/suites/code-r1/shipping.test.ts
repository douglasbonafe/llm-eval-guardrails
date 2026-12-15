import { describe, it, expect } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping";

const cart = (overrides: Partial<Cart> = {}): Cart => ({
  subtotalCents: 5000,
  weightGrams: 1000,
  oversized: false,
  ...overrides,
});

describe("quoteShipping validation", () => {
  it("throws RangeError for zero weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws with the weight message for zero weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow("weightGrams must be a positive integer");
  });

  it("throws for negative weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: -5 }), "standard", "domestic")).toThrow("weightGrams must be a positive integer");
  });

  it("throws for fractional weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1.5 }), "standard", "domestic")).toThrow("weightGrams must be a positive integer");
  });

  it("throws for NaN weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws for Infinity weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: Infinity }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for negative subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws with the subtotal message for negative subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow("subtotalCents must be a non-negative integer");
  });

  it("throws for fractional subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: 10.5 }), "standard", "domestic")).toThrow("subtotalCents must be a non-negative integer");
  });

  it("throws for NaN subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("reports the weight error first when both weight and subtotal are invalid", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0, subtotalCents: -1 }), "standard", "domestic")).toThrow("weightGrams must be a positive integer");
  });

  it("accepts a zero subtotal", () => {
    expect(quoteShipping(cart({ subtotalCents: 0 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("accepts a weight of 1 gram", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });

  it("validates input before returning unavailable for overnight remote oversized", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0, oversized: true }), "overnight", "remote")).toThrow(RangeError);
  });
});

describe("quoteShipping base prices", () => {
  it("quotes standard domestic base price", () => {
    expect(quoteShipping(cart(), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("quotes expedited domestic base price", () => {
    expect(quoteShipping(cart(), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("quotes overnight domestic base price", () => {
    expect(quoteShipping(cart(), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });
});

describe("quoteShipping weight steps", () => {
  it("adds no step at exactly 2000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "standard", "domestic").costCents).toBe(599);
  });

  it("adds no step at 2999 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 2999 }), "standard", "domestic").costCents).toBe(599);
  });

  it("adds one step at 3000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "standard", "domestic").costCents).toBe(749);
  });

  it("adds one step at 3999 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3999 }), "standard", "domestic").costCents).toBe(749);
  });

  it("adds two steps at 4000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 4000 }), "standard", "domestic").costCents).toBe(899);
  });

  it("adds eight steps at 10000 grams for standard", () => {
    expect(quoteShipping(cart({ weightGrams: 10000 }), "standard", "domestic").costCents).toBe(1799);
  });

  it("uses the expedited per-step rate", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "expedited", "domestic").costCents).toBe(1799);
  });

  it("uses the overnight per-step rate", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "overnight", "domestic").costCents).toBe(3499);
  });

  it("uses the overnight per-step rate for a heavy cart", () => {
    expect(quoteShipping(cart({ weightGrams: 10000 }), "overnight", "domestic").costCents).toBe(6999);
  });

  it("never gives a negative step count for very light carts", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "expedited", "domestic").costCents).toBe(1499);
  });
});

describe("quoteShipping oversized surcharge", () => {
  it("adds the oversized surcharge to standard", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 1599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("adds the oversized surcharge to expedited", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "domestic").costCents).toBe(2499);
  });

  it("adds the oversized surcharge to overnight domestic", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 3999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });

  it("combines weight steps and the oversized surcharge", () => {
    expect(quoteShipping(cart({ weightGrams: 3000, oversized: true }), "standard", "domestic").costCents).toBe(1749);
  });
});

describe("quoteShipping free shipping", () => {
  it("is free for standard when subtotal is 9901", () => {
    expect(quoteShipping(cart({ subtotalCents: 9901 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("is not free for standard when subtotal is exactly 9900", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("is not free for standard when subtotal is 9899", () => {
    expect(quoteShipping(cart({ subtotalCents: 9899 }), "standard", "domestic").freeShipping).toBe(false);
  });

  it("is free for standard with a very large subtotal", () => {
    expect(quoteShipping(cart({ subtotalCents: 1000000 }), "standard", "domestic").costCents).toBe(0);
  });

  it("is free for standard remote above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 10000 }), "standard", "remote")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("waives weight steps and oversized surcharge when free", () => {
    expect(quoteShipping(cart({ subtotalCents: 10000, weightGrams: 10000, oversized: true }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("does not give free shipping on expedited above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000 }), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("does not give free shipping on overnight above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000 }), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });
});

describe("quoteShipping remote region", () => {
  it("applies the remote multiplier to standard with half-up rounding", () => {
    expect(quoteShipping(cart(), "standard", "remote")).toEqual({
      available: true,
      costCents: 899,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("applies the remote multiplier to expedited with half-up rounding", () => {
    expect(quoteShipping(cart(), "expedited", "remote").costCents).toBe(2249);
  });

  it("applies the remote multiplier to overnight when not oversized", () => {
    expect(quoteShipping(cart(), "overnight", "remote")).toEqual({
      available: true,
      costCents: 4499,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });

  it("applies the remote multiplier after the oversized surcharge on standard", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(2399);
  });

  it("applies the remote multiplier after the oversized surcharge on expedited", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote")).toEqual({
      available: true,
      costCents: 3749,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("applies the remote multiplier after weight steps", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "expedited", "remote").costCents).toBe(2699);
  });

  it("keeps the standard weight cost unrounded when the multiplied value is whole", () => {
    expect(quoteShipping(cart({ weightGrams: 4000 }), "standard", "remote").costCents).toBe(1349);
  });
});

describe("quoteShipping overnight remote oversized", () => {
  it("is unavailable", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });

  it("is unavailable regardless of weight", () => {
    expect(quoteShipping(cart({ oversized: true, weightGrams: 9000 }), "overnight", "remote").available).toBe(false);
  });

  it("is unavailable regardless of subtotal", () => {
    expect(quoteShipping(cart({ oversized: true, subtotalCents: 500000 }), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });

  it("is still available for expedited remote oversized", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote").available).toBe(true);
  });

  it("is still available for standard remote oversized", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").available).toBe(true);
  });

  it("is still available for overnight domestic oversized", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic").available).toBe(true);
  });

  it("is still available for overnight remote when not oversized", () => {
    expect(quoteShipping(cart({ oversized: false }), "overnight", "remote").available).toBe(true);
  });
});

describe("quoteShipping delivery estimates", () => {
  it("reports 5 business days for standard", () => {
    expect(quoteShipping(cart(), "standard", "domestic").etaBusinessDays).toBe(5);
  });

  it("reports 2 business days for expedited", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").etaBusinessDays).toBe(2);
  });

  it("reports 1 business day for overnight", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").etaBusinessDays).toBe(1);
  });

  it("does not change the estimate for remote regions", () => {
    expect(quoteShipping(cart(), "expedited", "remote").etaBusinessDays).toBe(2);
  });
});
