import { describe, it, expect } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping.types";

function cart(overrides: Partial<Cart> = {}): Cart {
  return { subtotalCents: 1000, weightGrams: 1000, oversized: false, ...overrides };
}

describe("S1 base price by tier", () => {
  it("standard domestic light cart costs 599", () => {
    const q = quoteShipping(cart(), "standard", "domestic");
    expect(q.available).toBe(true);
    expect(q.costCents).toBe(599);
    expect(q.freeShipping).toBe(false);
  });

  it("expedited domestic light cart costs 1499", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").costCents).toBe(1499);
  });

  it("overnight domestic light cart costs 2999", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").costCents).toBe(2999);
  });
});

describe("S2 weight steps", () => {
  it("1 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic").costCents).toBe(599);
  });

  it("exactly 2000 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "standard", "domestic").costCents).toBe(599);
  });

  it("2001 g adds one step (standard 150)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "domestic").costCents).toBe(749);
  });

  it("3000 g adds one step (standard 150)", () => {
    expect(quoteShipping(cart({ weightGrams: 3000 }), "standard", "domestic").costCents).toBe(749);
  });

  it("3001 g adds two steps (standard 300)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "standard", "domestic").costCents).toBe(899);
  });

  it("expedited step is 300 (3001 g = 1499 + 600)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "expedited", "domestic").costCents).toBe(2099);
  });

  it("expedited 2000 g adds nothing", () => {
    expect(quoteShipping(cart({ weightGrams: 2000 }), "expedited", "domestic").costCents).toBe(1499);
  });

  it("overnight step is 500 (3001 g = 2999 + 1000)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "overnight", "domestic").costCents).toBe(3999);
  });

  it("overnight 2001 g adds one step of 500", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "overnight", "domestic").costCents).toBe(3499);
  });

  it("spec example: expedited 3500 g domestic costs 2099 with eta 2", () => {
    const q = quoteShipping(
      { subtotalCents: 4000, weightGrams: 3500, oversized: false },
      "expedited",
      "domestic",
    );
    expect(q).toEqual({ available: true, costCents: 2099, freeShipping: false, etaBusinessDays: 2 });
  });
});

describe("S3 remote regions", () => {
  it("standard remote is multiplied by 1.5 and rounded half up (898.5 -> 899)", () => {
    expect(quoteShipping(cart(), "standard", "remote").costCents).toBe(899);
  });

  it("expedited remote rounds half up (2248.5 -> 2249)", () => {
    expect(quoteShipping(cart(), "expedited", "remote").costCents).toBe(2249);
  });

  it("remote multiplier applies to base plus weight (standard 2001 g: 749 -> 1123.5 -> 1124)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "standard", "remote").costCents).toBe(1124);
  });

  it("remote multiplier applies to base plus weight (standard 3001 g: 899 -> 1348.5 -> 1349)", () => {
    expect(quoteShipping(cart({ weightGrams: 3001 }), "standard", "remote").costCents).toBe(1349);
  });

  it("remote multiplier applies to base plus weight (expedited 2001 g: 1799 -> 2698.5 -> 2699)", () => {
    expect(quoteShipping(cart({ weightGrams: 2001 }), "expedited", "remote").costCents).toBe(2699);
  });

  it("overnight is not offered to remote regions", () => {
    expect(quoteShipping(cart(), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });

  it("overnight remote unavailable even when heavy and oversized", () => {
    const q = quoteShipping(
      cart({ weightGrams: 9000, oversized: true, subtotalCents: 50000 }),
      "overnight",
      "remote",
    );
    expect(q).toEqual({ available: false, costCents: 0, freeShipping: false, etaBusinessDays: 0 });
  });
});

describe("S4 oversized surcharge", () => {
  it("oversized adds a flat 1000 to standard domestic", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "domestic").costCents).toBe(1599);
  });

  it("oversized adds a flat 1000 to expedited domestic", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "domestic").costCents).toBe(2499);
  });

  it("oversized adds a flat 1000 to overnight domestic", () => {
    expect(quoteShipping(cart({ oversized: true }), "overnight", "domestic").costCents).toBe(3999);
  });

  it("oversized surcharge is added after the remote multiplier and not multiplied (standard: 899 + 1000)", () => {
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(1899);
  });

  it("oversized surcharge is not multiplied for expedited remote (2249 + 1000)", () => {
    expect(quoteShipping(cart({ oversized: true }), "expedited", "remote").costCents).toBe(3249);
  });

  it("oversized surcharge stacks with weight steps (standard 3001 g: 899 + 1000)", () => {
    expect(
      quoteShipping(cart({ oversized: true, weightGrams: 3001 }), "standard", "domestic").costCents,
    ).toBe(1899);
  });
});

describe("S5 free shipping", () => {
  it("standard domestic with subtotal exactly 9900 ships free", () => {
    const q = quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic");
    expect(q.costCents).toBe(0);
    expect(q.freeShipping).toBe(true);
    expect(q.available).toBe(true);
  });

  it("standard domestic with subtotal 9899 is not free", () => {
    const q = quoteShipping(cart({ subtotalCents: 9899 }), "standard", "domestic");
    expect(q.costCents).toBe(599);
    expect(q.freeShipping).toBe(false);
  });

  it("standard domestic with subtotal well above threshold is free", () => {
    const q = quoteShipping(cart({ subtotalCents: 50000 }), "standard", "domestic");
    expect(q.costCents).toBe(0);
    expect(q.freeShipping).toBe(true);
  });

  it("free shipping applies regardless of weight surcharge", () => {
    const q = quoteShipping(cart({ subtotalCents: 9900, weightGrams: 8000 }), "standard", "domestic");
    expect(q.costCents).toBe(0);
    expect(q.freeShipping).toBe(true);
  });

  it("expedited is never free even above threshold", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "expedited", "domestic");
    expect(q.costCents).toBe(1499);
    expect(q.freeShipping).toBe(false);
  });

  it("overnight is never free even above threshold", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "overnight", "domestic");
    expect(q.costCents).toBe(2999);
    expect(q.freeShipping).toBe(false);
  });

  it("remote region is never free even above threshold", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000 }), "standard", "remote");
    expect(q.costCents).toBe(899);
    expect(q.freeShipping).toBe(false);
  });

  it("oversized cart is never free even above threshold", () => {
    const q = quoteShipping(cart({ subtotalCents: 20000, oversized: true }), "standard", "domestic");
    expect(q.costCents).toBe(1599);
    expect(q.freeShipping).toBe(false);
  });
});

describe("S6 delivery estimate", () => {
  it("standard domestic eta is 5 days", () => {
    expect(quoteShipping(cart(), "standard", "domestic").etaBusinessDays).toBe(5);
  });

  it("expedited domestic eta is 2 days", () => {
    expect(quoteShipping(cart(), "expedited", "domestic").etaBusinessDays).toBe(2);
  });

  it("overnight domestic eta is 1 day", () => {
    expect(quoteShipping(cart(), "overnight", "domestic").etaBusinessDays).toBe(1);
  });

  it("standard remote eta is 7 days (5 + 2)", () => {
    expect(quoteShipping(cart(), "standard", "remote").etaBusinessDays).toBe(7);
  });

  it("expedited remote eta is 4 days (2 + 2)", () => {
    expect(quoteShipping(cart(), "expedited", "remote").etaBusinessDays).toBe(4);
  });

  it("free shipping does not change the eta", () => {
    const q = quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic");
    expect(q.freeShipping).toBe(true);
    expect(q.etaBusinessDays).toBe(5);
  });
});

describe("S7 validation", () => {
  it("accepts weight of 1 g", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1 }), "standard", "domestic")).not.toThrow();
  });

  it("accepts subtotal of 0", () => {
    const q = quoteShipping(cart({ subtotalCents: 0 }), "standard", "domestic");
    expect(q.costCents).toBe(599);
    expect(q.freeShipping).toBe(false);
  });

  it("throws RangeError for weight 0", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for negative weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for non-integer weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: 1500.5 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for NaN weight", () => {
    expect(() => quoteShipping(cart({ weightGrams: Number.NaN }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for negative subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: -1 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for non-integer subtotal", () => {
    expect(() => quoteShipping(cart({ subtotalCents: 100.5 }), "standard", "domestic")).toThrow(RangeError);
  });

  it("throws RangeError for invalid input on other tiers and regions", () => {
    expect(() => quoteShipping(cart({ weightGrams: 0 }), "expedited", "remote")).toThrow(RangeError);
  });
});
