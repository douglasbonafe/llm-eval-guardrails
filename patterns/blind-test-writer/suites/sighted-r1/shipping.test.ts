import { describe, it, expect } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping";

function cart(over: Partial<Cart> = {}): Cart {
  return { subtotalCents: 0, weightGrams: 1000, oversized: false, ...over };
}

describe("S1 base price by tier", () => {
  it("standard base is 599", () => {
    expect(quoteShipping(cart(), "standard", "domestic").costCents).toBe(599);
  });
  it("expedited base is 1499", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").costCents).toBe(1499);
  });
  it("overnight base is 2999", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").costCents).toBe(2999);
  });
  it("a normal quote is available", () => {
    expect(quoteShipping(cart(), "standard", "domestic").available).toBe(true);
  });
});

describe("S2 weight steps", () => {
  it("1 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });
  it("exactly 2000 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "standard", "domestic").costCents).toBe(599);
  });
  it("2001 g adds one step (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "domestic").costCents).toBe(749);
  });
  it("exactly 3000 g adds one step (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "standard", "domestic").costCents).toBe(749);
  });
  it("3001 g adds two steps (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "standard", "domestic").costCents).toBe(899);
  });
  it("4000 g adds two steps (standard)", () => {
    expect(quoteShipping(cart({ weightGrams: 4000 }), "standard", "domestic").costCents).toBe(899);
  });
  it("expedited step is 300: 2001 g", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "expedited", "domestic").costCents).toBe(1799);
  });
  it("expedited step is 300: 3001 g", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "expedited", "domestic").costCents).toBe(2099);
  });
  it("overnight step is 500: 2001 g", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "overnight", "domestic").costCents).toBe(3499);
  });
  it("overnight step is 500: 3001 g", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "overnight", "domestic").costCents).toBe(3999);
  });
});

describe("S3 remote regions", () => {
  it("standard remote multiplies 599 by 1.5 and rounds half up to 899", () => {
    expect(quoteShipping(cart(), "standard", "remote").costCents).toBe(899);
  });
  it("expedited remote multiplies 1499 by 1.5 and rounds half up to 2249", () => {
    expect(quoteShipping(cart(), "expedited", "remote").costCents).toBe(2249);
  });
  it("remote multiplier applies to base plus weight (standard 2001 g)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "remote").costCents).toBe(1124);
  });
  it("remote multiplier applies to base plus weight (standard 3001 g)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "standard", "remote").costCents).toBe(1349);
  });
  it("remote multiplier applies to base plus weight (expedited 2001 g)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "expedited", "remote").costCents).toBe(2699);
  });
  it("remote standard is still available", () => {
    expect(quoteShipping(cart(), "standard", "remote").available).toBe(true);
  });
  it("overnight to remote is not available", () => {
    expect(quoteShipping(cart(), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
  it("overnight to remote is unavailable when oversized too", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
  it("overnight to remote is unavailable even with a large subtotal", () => {
    expect(quoteShipping(cart({ subtotalCents: 50000 }), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
  it("overnight to remote is unavailable for a heavy cart", () => {
    expect(quoteShipping(cart({ weightGrams: 10000 }), "overnight", "remote").available).toBe(false);
  });
});

describe("S4 oversized surcharge", () => {
  it("standard domestic oversized adds 1000", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "domestic").costCents).toBe(1599);
  });
  it("expedited domestic oversized adds 1000", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "domestic").costCents).toBe(2499);
  });
  it("overnight domestic oversized adds 1000", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic").costCents).toBe(3999);
  });
  it("oversized surcharge is not multiplied by the remote multiplier (standard)", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(1899);
  });
  it("oversized surcharge is not multiplied by the remote multiplier (expedited)", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote").costCents).toBe(3249);
  });
  it("oversized surcharge is added after the remote multiplier with weight steps", () => {
    expect(quoteShipping(cart({ oversized: true, weightGrams: 3001 }), "standard", "remote").costCents).toBe(2349);
  });
  it("oversized surcharge stacks with weight steps domestically", () => {
    expect(quoteShipping(cart({ oversized: true, weightGrams: 3001 }), "standard", "domestic").costCents).toBe(1899);
  });
});

describe("S5 free shipping", () => {
  it("standard domestic at exactly 9900 is free (inclusive threshold)", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });
  it("standard domestic at 9899 is not free", () => {
    expect(quoteShipping(cart({ subtotalCents: 9899 }), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
  it("standard domestic at 9901 is free", () => {
    const q = quoteShipping(cart({ subtotalCents: 9901 }), "standard", "domestic");
    expect(q.costCents).toBe(0);
    expect(q.freeShipping).toBe(true);
  });
  it("free shipping applies regardless of weight", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000, weightGrams: 10000 }), "standard", "domestic");
    expect(q.costCents).toBe(0);
    expect(q.freeShipping).toBe(true);
  });
  it("expedited is never free", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "expedited", "domestic");
    expect(q.costCents).toBe(1499);
    expect(q.freeShipping).toBe(false);
  });
  it("overnight is never free", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "overnight", "domestic");
    expect(q.costCents).toBe(2999);
    expect(q.freeShipping).toBe(false);
  });
  it("remote standard is never free", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "standard", "remote");
    expect(q.costCents).toBe(899);
    expect(q.freeShipping).toBe(false);
  });
  it("oversized standard domestic is not free at 9900", () => {
    const q = quoteShipping(cart({ subtotalCents: 9900, oversized: true }), "standard", "domestic");
    expect(q.costCents).toBe(1599);
    expect(q.freeShipping).toBe(false);
  });
  it("oversized standard domestic is not free well above the threshold", () => {
    const q = quoteShipping(cart({ subtotalCents: 50000, oversized: true }), "standard", "domestic");
    expect(q.costCents).toBe(1599);
    expect(q.freeShipping).toBe(false);
  });
});

describe("S6 delivery estimate", () => {
  it("standard domestic takes 5 business days", () => {
    expect(quoteShipping(cart(), "standard", "domestic").etaBusinessDays).toBe(5);
  });
  it("expedited domestic takes 2 business days", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").etaBusinessDays).toBe(2);
  });
  it("overnight domestic takes 1 business day", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").etaBusinessDays).toBe(1);
  });
  it("standard remote adds 2 days", () => {
    expect(quoteShipping(cart(), "standard", "remote").etaBusinessDays).toBe(7);
  });
  it("expedited remote adds 2 days", () => {
    expect(quoteShipping(cart(), "expedited", "remote").etaBusinessDays).toBe(4);
  });
  it("free shipping does not change the estimate", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic").etaBusinessDays).toBe(5);
  });
});

describe("Example from the spec", () => {
  it("3500 g domestic expedited, subtotal 4000, costs 2099 with eta 2", () => {
    expect(quoteShipping({ subtotalCents: 4000, weightGrams: 3500, oversized: false }, "expedited", "domestic")).toEqual({
      available: true,
      costCents: 2099,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });
});

describe("S7 validation", () => {
  it("weight 0 throws RangeError", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(RangeError);
  });
  it("negative weight throws RangeError", () => {
    expect(() => quoteShipping(cart({ weightGrams: -1 }), "standard", "domestic")).toThrow(RangeError);
  });
  it("non-integer weight throws RangeError", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1.5 }), "standard", "domestic")).toThrow(RangeError);
  });
  it("negative subtotal throws RangeError", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(RangeError);
  });
  it("non-integer subtotal throws RangeError", () => {
    expect(() => quoteShipping(cart({ subtotalCents: 10.5 }), "standard", "domestic")).toThrow(RangeError);
  });
  it("invalid weight throws for expedited remote too", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "expedited", "remote")).toThrow(RangeError);
  });
  it("subtotal 0 is valid", () => {
    expect(quoteShipping(cart({ subtotalCents: 0 }), "standard", "domestic").costCents).toBe(599);
  });
  it("weight 1 is valid", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });
});
