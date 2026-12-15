import { describe, expect, it } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping";

const cart = (over: Partial<Cart> = {}): Cart => ({
  subtotalCents: 5000,
  weightGrams: 1000,
  oversized: false,
  ...over,
});

describe("quoteShipping validation", () => {
  it("throws RangeError when weight is zero", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws the weight message when weight is zero", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(
      "weightGrams must be a positive integer",
    );
  });

  it("throws when weight is negative", () => {
    expect(() => quoteShipping(cart({ weightGrams: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws when weight is not an integer", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1.5 }), "standard", "domestic")).toThrow(
      "weightGrams must be a positive integer",
    );
  });

  it("throws when weight is NaN", () => {
    expect(() => quoteShipping(cart({ weightGrams: NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws when weight is Infinity", () => {
    expect(() => quoteShipping(cart({ weightGrams: Infinity }), "standard", "domestic")).toThrow(RangeError);
  });

  it("accepts the minimum valid weight of 1 gram", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });

  it("throws RangeError when subtotal is negative", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws the subtotal message when subtotal is negative", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(
      "subtotalCents must be a non-negative integer",
    );
  });

  it("throws when subtotal is not an integer", () => {
    expect(() => quoteShipping(cart({ subtotalCents: 10.5 }), "standard", "domestic")).toThrow(
      "subtotalCents must be a non-negative integer",
    );
  });

  it("throws when subtotal is NaN", () => {
    expect(() => quoteShipping(cart({ subtotalCents: NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("accepts a subtotal of zero", () => {
    expect(quoteShipping(cart({ subtotalCents: 0 }), "standard", "domestic").costCents).toBe(599);
  });

  it("reports the weight error first when both weight and subtotal are invalid", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0, subtotalCents: -5 }), "standard", "domestic")).toThrow(
      "weightGrams must be a positive integer",
    );
  });

  it("validates input before returning unavailable for overnight remote oversized", () => {
    expect(() =>
      quoteShipping(cart({ weightGrams: 0, oversized: true }), "overnight", "remote"),
    ).toThrow(RangeError);
  });
});

describe("quoteShipping base cost and eta", () => {
  it("quotes standard domestic at 599 cents with 5 days", () => {
    expect(quoteShipping(cart(), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("quotes expedited domestic at 1499 cents with 2 days", () => {
    expect(quoteShipping(cart(), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("quotes overnight domestic at 2999 cents with 1 day", () => {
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

  it("adds one standard step at 3000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "standard", "domestic").costCents).toBe(749);
  });

  it("adds one expedited step at 3000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "expedited", "domestic").costCents).toBe(1799);
  });

  it("adds one overnight step at 3000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "overnight", "domestic").costCents).toBe(3499);
  });

  it("still counts one step at 3999 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 3999 }), "standard", "domestic").costCents).toBe(749);
  });

  it("counts two steps at 4000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 4000 }), "standard", "domestic").costCents).toBe(899);
  });

  it("counts three standard steps at 5000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "standard", "domestic").costCents).toBe(1049);
  });

  it("counts three expedited steps at 5000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "expedited", "domestic").costCents).toBe(2399);
  });

  it("counts three overnight steps at 5000 grams", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "overnight", "domestic").costCents).toBe(4499);
  });

  it("never gives a negative step for light carts", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "expedited", "domestic").costCents).toBe(1499);
  });

  it("does not change eta with heavier weight", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "expedited", "domestic").etaBusinessDays).toBe(2);
  });
});

describe("quoteShipping oversized surcharge", () => {
  it("adds 1000 cents to standard when oversized", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "domestic").costCents).toBe(1599);
  });

  it("adds 1000 cents to expedited when oversized", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "domestic").costCents).toBe(2499);
  });

  it("adds 1000 cents to overnight when oversized domestically", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 3999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });

  it("combines weight steps and oversized surcharge", () => {
    expect(quoteShipping(cart({ weightGrams: 3000, oversized: true }), "standard", "domestic").costCents).toBe(1749);
  });
});

describe("quoteShipping remote region", () => {
  it("rounds standard remote 598.5 style halves up to 899", () => {
    expect(quoteShipping(cart(), "standard", "remote").costCents).toBe(899);
  });

  it("rounds expedited remote half up to 2249", () => {
    expect(quoteShipping(cart(), "expedited", "remote").costCents).toBe(2249);
  });

  it("rounds overnight remote half up to 4499", () => {
    expect(quoteShipping(cart(), "overnight", "remote")).toEqual({
      available: true,
      costCents: 4499,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });

  it("applies the remote multiplier after weight steps for standard", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "standard", "remote").costCents).toBe(1574);
  });

  it("applies the remote multiplier after weight steps for expedited", () => {
    expect(quoteShipping(cart({ weightGrams: 5000 }), "expedited", "remote").costCents).toBe(3599);
  });

  it("applies the remote multiplier after weight steps for overnight", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "overnight", "remote").costCents).toBe(5249);
  });

  it("applies the remote multiplier after the oversized surcharge for standard", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(2399);
  });

  it("applies the remote multiplier after the oversized surcharge for expedited", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote")).toEqual({
      available: true,
      costCents: 3749,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });
});

describe("quoteShipping overnight unavailability", () => {
  it("is unavailable for overnight remote oversized carts", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });

  it("stays unavailable regardless of a large subtotal", () => {
    expect(
      quoteShipping(cart({ oversized: true, subtotalCents: 1000000 }), "overnight", "remote").available,
    ).toBe(false);
  });

  it("stays unavailable regardless of weight", () => {
    expect(
      quoteShipping(cart({ oversized: true, weightGrams: 9000 }), "overnight", "remote").costCents,
    ).toBe(0);
  });

  it("keeps overnight available for remote non-oversized carts", () => {
    expect(quoteShipping(cart(), "overnight", "remote").available).toBe(true);
  });

  it("keeps overnight available for domestic oversized carts", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic").available).toBe(true);
  });

  it("keeps expedited available for remote oversized carts", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote").available).toBe(true);
  });

  it("keeps standard available for remote oversized carts", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").available).toBe(true);
  });
});

describe("quoteShipping free shipping", () => {
  it("is not free for standard at exactly 9900 cents", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("is free for standard at 9901 cents", () => {
    expect(quoteShipping(cart({ subtotalCents: 9901 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("is free for standard well above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 500000 }), "standard", "domestic").freeShipping).toBe(true);
  });

  it("is not free for standard just below the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 9899 }), "standard", "domestic").freeShipping).toBe(false);
  });

  it("ignores weight when standard shipping is free", () => {
    expect(
      quoteShipping(cart({ subtotalCents: 20000, weightGrams: 9000 }), "standard", "domestic").costCents,
    ).toBe(0);
  });

  it("ignores the oversized surcharge when standard shipping is free", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000, oversized: true }), "standard", "domestic").costCents).toBe(0);
  });

  it("ignores the remote multiplier when standard shipping is free", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000 }), "standard", "remote")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("is free for standard remote oversized heavy carts above the threshold", () => {
    expect(
      quoteShipping(cart({ subtotalCents: 20000, oversized: true, weightGrams: 8000 }), "standard", "remote"),
    ).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("is never free for expedited even above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 50000 }), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("is never free for overnight even above the threshold", () => {
    expect(quoteShipping(cart({ subtotalCents: 50000 }), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });
});
