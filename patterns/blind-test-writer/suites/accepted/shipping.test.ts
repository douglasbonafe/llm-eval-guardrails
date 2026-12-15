import { describe, it, expect } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping.types";

const cart = (over: Partial<Cart> = {}): Cart => ({
  subtotalCents: 1000,
  weightGrams: 1000,
  oversized: false,
  ...over,
});

describe("S1 base price by tier", () => {
  it("standard domestic base is 599", () => {
    expect(quoteShipping(cart(), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("expedited domestic base is 1499", () => {
    expect(quoteShipping(cart(), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("overnight domestic base is 2999", () => {
    expect(quoteShipping(cart(), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });
});

describe("S2 weight steps", () => {
  it("1 g adds nothing (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });

  it("exactly 2000 g adds nothing (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "standard", "domestic").costCents).toBe(599);
  });

  it("2001 g adds one step (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "domestic").costCents).toBe(749);
  });

  it("3000 g adds one step (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "standard", "domestic").costCents).toBe(749);
  });

  it("3001 g adds two steps (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "standard", "domestic").costCents).toBe(899);
  });

  it("expedited step is 300: 2000 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "expedited", "domestic").costCents).toBe(1499);
  });

  it("expedited step is 300: 2001 g adds one step", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "expedited", "domestic").costCents).toBe(1799);
  });

  it("expedited step is 300: 3001 g adds two steps", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "expedited", "domestic").costCents).toBe(2099);
  });

  it("overnight step is 500: 2000 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "overnight", "domestic").costCents).toBe(2999);
  });

  it("overnight step is 500: 2001 g adds one step", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "overnight", "domestic").costCents).toBe(3499);
  });

  it("overnight step is 500: 3001 g adds two steps", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "overnight", "domestic").costCents).toBe(3999);
  });

  it("spec example: expedited domestic 3500 g, subtotal 4000", () => {
    expect(
      quoteShipping(cart({ weightGrams: 3500, subtotalCents: 4000 }), "expedited", "domestic"),
    ).toEqual({
      available: true,
      costCents: 2099,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("a very heavy cart adds one step per started 1000 g (10000 g standard = 8 steps)", () => {
    expect(quoteShipping(cart({ weightGrams: 10000 }), "standard", "domestic").costCents).toBe(1799);
  });
});

describe("S3 remote regions", () => {
  it("standard remote: 599 x 1.5 = 898.5 rounds half up to 899", () => {
    expect(quoteShipping(cart(), "standard", "remote").costCents).toBe(899);
  });

  it("expedited remote: 1499 x 1.5 = 2248.5 rounds half up to 2249", () => {
    expect(quoteShipping(cart(), "expedited", "remote").costCents).toBe(2249);
  });

  it("multiplier applies to base plus weight (standard 2001 g: 749 x 1.5 = 1123.5 -> 1124)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "remote").costCents).toBe(1124);
  });

  it("multiplier applies to base plus weight (expedited 3001 g: 2099 x 1.5 = 3148.5 -> 3149)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "expedited", "remote").costCents).toBe(3149);
  });

  it("overnight is not offered to remote regions", () => {
    expect(quoteShipping(cart(), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });

  it("overnight remote is unavailable even when oversized and with a large subtotal", () => {
    expect(
      quoteShipping(cart({ oversized: true, subtotalCents: 50000, weightGrams: 9000 }), "overnight", "remote"),
    ).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
});

describe("S4 oversized surcharge", () => {
  it("adds a flat 1000 domestic standard", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "domestic").costCents).toBe(1599);
  });

  it("adds a flat 1000 domestic expedited", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "domestic").costCents).toBe(2499);
  });

  it("adds a flat 1000 domestic overnight", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic").costCents).toBe(3999);
  });

  it("is added after the remote multiplier and not multiplied (standard remote: 899 + 1000)", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(1899);
  });

  it("is added after the remote multiplier and not multiplied (expedited remote: 2249 + 1000)", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote").costCents).toBe(3249);
  });

  it("combines with weight steps (standard domestic 3001 g oversized: 899 + 1000)", () => {
    expect(
      quoteShipping(cart({ oversized: true, weightGrams: 3001 }), "standard", "domestic").costCents,
    ).toBe(1899);
  });
});

describe("S5 free shipping", () => {
  it("subtotal exactly 9900 qualifies (inclusive threshold)", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("subtotal 9899 does not qualify", () => {
    expect(quoteShipping(cart({ subtotalCents: 9899 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });

  it("subtotal above the threshold qualifies", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000 }), "standard", "domestic").costCents).toBe(0);
  });

  it("heavy cart still ships free when all conditions hold", () => {
    expect(
      quoteShipping(cart({ subtotalCents: 10000, weightGrams: 5000 }), "standard", "domestic"),
    ).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });

  it("expedited never ships free", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });

  it("overnight never ships free", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });

  it("remote region never ships free", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "remote")).toEqual({
      available: true,
      costCents: 899,
      freeShipping: false,
      etaBusinessDays: 7,
    });
  });

  it("oversized cart never ships free", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900, oversized: true }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 1599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
});

describe("S6 delivery estimate", () => {
  it("standard domestic is 5 days", () => {
    expect(quoteShipping(cart(), "standard", "domestic").etaBusinessDays).toBe(5);
  });

  it("expedited domestic is 2 days", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").etaBusinessDays).toBe(2);
  });

  it("overnight domestic is 1 day", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").etaBusinessDays).toBe(1);
  });

  it("standard remote adds 2 days (7)", () => {
    expect(quoteShipping(cart(), "standard", "remote").etaBusinessDays).toBe(7);
  });

  it("expedited remote adds 2 days (4)", () => {
    expect(quoteShipping(cart(), "expedited", "remote").etaBusinessDays).toBe(4);
  });

  it("free shipping does not change the estimate", () => {
    const free = quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic");
    expect(free.freeShipping).toBe(true);
    expect(free.etaBusinessDays).toBe(5);
  });
});

describe("S7 validation", () => {
  it("throws RangeError when weightGrams is 0", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError when weightGrams is negative", () => {
    expect(() => quoteShipping(cart({ weightGrams: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError when weightGrams is not an integer", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1.5 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError when weightGrams is NaN", () => {
    expect(() => quoteShipping(cart({ weightGrams: Number.NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("accepts weightGrams of 1 (smallest valid weight)", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });

  it("throws RangeError when subtotalCents is negative", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError when subtotalCents is not an integer", () => {
    expect(() => quoteShipping(cart({ subtotalCents: 99.5 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("accepts subtotalCents of 0", () => {
    expect(quoteShipping(cart({ subtotalCents: 0 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
});
