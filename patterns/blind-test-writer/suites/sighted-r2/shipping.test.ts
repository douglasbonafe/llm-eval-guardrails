import { describe, it, expect } from "vitest";
import { quoteShipping } from "../../src/shipping";
import type { Cart } from "../../src/shipping";

const cart = (weightGrams: number, subtotalCents = 0, oversized = false): Cart => ({
  weightGrams,
  subtotalCents,
  oversized,
});

describe("S1 base price by tier", () => {
  it("standard base is 599", () => {
    expect(quoteShipping(cart(1000), "standard", "domestic").costCents).toBe(599);
  });
  it("expedited base is 1499", () => {
    expect(quoteShipping(cart(1000), "expedited", "domestic").costCents).toBe(1499);
  });
  it("overnight base is 2999", () => {
    expect(quoteShipping(cart(1000), "overnight", "domestic").costCents).toBe(2999);
  });
  it("a normal quote is available and not free", () => {
    expect(quoteShipping(cart(1000), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
});

describe("S2 weight", () => {
  it("2000 g adds nothing (standard)", () => {
    expect(quoteShipping(cart(2000), "standard", "domestic").costCents).toBe(599);
  });
  it("1 g is accepted and adds nothing", () => {
    expect(quoteShipping(cart(1), "standard", "domestic").costCents).toBe(599);
  });
  it("2001 g adds one step (standard 150)", () => {
    expect(quoteShipping(cart(2001), "standard", "domestic").costCents).toBe(749);
  });
  it("3000 g adds one step (standard)", () => {
    expect(quoteShipping(cart(3000), "standard", "domestic").costCents).toBe(749);
  });
  it("3001 g adds two steps (standard)", () => {
    expect(quoteShipping(cart(3001), "standard", "domestic").costCents).toBe(899);
  });
  it("expedited step is 300: 2001 g", () => {
    expect(quoteShipping(cart(2001), "expedited", "domestic").costCents).toBe(1799);
  });
  it("expedited 3001 g adds two steps", () => {
    expect(quoteShipping(cart(3001), "expedited", "domestic").costCents).toBe(2099);
  });
  it("overnight step is 500: 2001 g", () => {
    expect(quoteShipping(cart(2001), "overnight", "domestic").costCents).toBe(3499);
  });
  it("overnight 3001 g adds two steps", () => {
    expect(quoteShipping(cart(3001), "overnight", "domestic").costCents).toBe(3999);
  });
  it("spec example: expedited 3500 g domestic costs 2099", () => {
    expect(quoteShipping(cart(3500, 4000), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 2099,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });
});

describe("S3 remote regions", () => {
  it("remote standard multiplies 599 by 1.5 rounding half up to 899", () => {
    expect(quoteShipping(cart(1000), "standard", "remote").costCents).toBe(899);
  });
  it("remote expedited multiplies 1499 by 1.5 rounding half up to 2249", () => {
    expect(quoteShipping(cart(1000), "expedited", "remote").costCents).toBe(2249);
  });
  it("remote multiplier applies to base plus weight (standard 2001 g: 749 -> 1124)", () => {
    expect(quoteShipping(cart(2001), "standard", "remote").costCents).toBe(1124);
  });
  it("remote multiplier applies to base plus weight (expedited 3001 g: 2099 -> 3149)", () => {
    expect(quoteShipping(cart(3001), "expedited", "remote").costCents).toBe(3149);
  });
  it("overnight is not offered to remote regions", () => {
    expect(quoteShipping(cart(1000), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
  it("overnight remote is unavailable when oversized too", () => {
    expect(quoteShipping(cart(1000, 0, true), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
  it("overnight remote is unavailable even with a large subtotal", () => {
    expect(quoteShipping(cart(1000, 20000), "overnight", "remote")).toEqual({
      available: false,
      costCents: 0,
      freeShipping: false,
      etaBusinessDays: 0,
    });
  });
});

describe("S4 oversized", () => {
  it("domestic oversized adds flat 1000 (standard)", () => {
    expect(quoteShipping(cart(1000, 0, true), "standard", "domestic").costCents).toBe(1599);
  });
  it("domestic oversized adds flat 1000 (expedited)", () => {
    expect(quoteShipping(cart(1000, 0, true), "expedited", "domestic").costCents).toBe(2499);
  });
  it("remote oversized surcharge is not multiplied (standard 899 + 1000)", () => {
    expect(quoteShipping(cart(1000, 0, true), "standard", "remote").costCents).toBe(1899);
  });
  it("remote oversized surcharge is not multiplied (expedited 2249 + 1000)", () => {
    expect(quoteShipping(cart(1000, 0, true), "expedited", "remote").costCents).toBe(3249);
  });
  it("oversized combines with weight steps (standard 3001 g domestic: 899 + 1000)", () => {
    expect(quoteShipping(cart(3001, 0, true), "standard", "domestic").costCents).toBe(1899);
  });
});

describe("S5 free shipping", () => {
  it("standard domestic at exactly 9900 is free (inclusive threshold)", () => {
    expect(quoteShipping(cart(1000, 9900), "standard", "domestic")).toEqual({
      available: true,
      costCents: 0,
      freeShipping: true,
      etaBusinessDays: 5,
    });
  });
  it("standard domestic at 9899 is not free", () => {
    expect(quoteShipping(cart(1000, 9899), "standard", "domestic")).toEqual({
      available: true,
      costCents: 599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
  it("standard domestic above the threshold is free", () => {
    expect(quoteShipping(cart(1000, 9901), "standard", "domestic").freeShipping).toBe(true);
  });
  it("free shipping ignores weight surcharges", () => {
    expect(quoteShipping(cart(5000, 9900), "standard", "domestic").costCents).toBe(0);
  });
  it("oversized cart is never free (9900 standard domestic: 599 + 1000)", () => {
    expect(quoteShipping(cart(1000, 9900, true), "standard", "domestic")).toEqual({
      available: true,
      costCents: 1599,
      freeShipping: false,
      etaBusinessDays: 5,
    });
  });
  it("expedited is never free at 9900", () => {
    expect(quoteShipping(cart(1000, 9900), "expedited", "domestic")).toEqual({
      available: true,
      costCents: 1499,
      freeShipping: false,
      etaBusinessDays: 2,
    });
  });
  it("overnight is never free at 9900", () => {
    expect(quoteShipping(cart(1000, 9900), "overnight", "domestic")).toEqual({
      available: true,
      costCents: 2999,
      freeShipping: false,
      etaBusinessDays: 1,
    });
  });
  it("remote standard is never free at 9900 (899)", () => {
    expect(quoteShipping(cart(1000, 9900), "standard", "remote")).toEqual({
      available: true,
      costCents: 899,
      freeShipping: false,
      etaBusinessDays: 7,
    });
  });
});

describe("S6 delivery estimate", () => {
  it("standard domestic is 5 days", () => {
    expect(quoteShipping(cart(1000), "standard", "domestic").etaBusinessDays).toBe(5);
  });
  it("expedited domestic is 2 days", () => {
    expect(quoteShipping(cart(1000), "expedited", "domestic").etaBusinessDays).toBe(2);
  });
  it("overnight domestic is 1 day", () => {
    expect(quoteShipping(cart(1000), "overnight", "domestic").etaBusinessDays).toBe(1);
  });
  it("remote standard adds 2 days (7)", () => {
    expect(quoteShipping(cart(1000), "standard", "remote").etaBusinessDays).toBe(7);
  });
  it("remote expedited adds 2 days (4)", () => {
    expect(quoteShipping(cart(1000), "expedited", "remote").etaBusinessDays).toBe(4);
  });
  it("free shipping does not change the estimate", () => {
    expect(quoteShipping(cart(1000, 9900), "standard", "domestic").etaBusinessDays).toBe(5);
  });
});

describe("S7 validation", () => {
  it("weight 0 throws RangeError", () => {
    expect(() => quoteShipping(cart(0), "standard", "domestic")).toThrow(RangeError);
  });
  it("negative weight throws RangeError", () => {
    expect(() => quoteShipping(cart(-1), "standard", "domestic")).toThrow(RangeError);
  });
  it("non-integer weight throws RangeError", () => {
    expect(() => quoteShipping(cart(1500.5), "standard", "domestic")).toThrow(RangeError);
  });
  it("NaN weight throws RangeError", () => {
    expect(() => quoteShipping(cart(NaN), "standard", "domestic")).toThrow(RangeError);
  });
  it("negative subtotal throws RangeError", () => {
    expect(() => quoteShipping(cart(1000, -1), "standard", "domestic")).toThrow(RangeError);
  });
  it("non-integer subtotal throws RangeError", () => {
    expect(() => quoteShipping(cart(1000, 100.5), "standard", "domestic")).toThrow(RangeError);
  });
  it("subtotal 0 is valid", () => {
    expect(() => quoteShipping(cart(1000, 0), "standard", "domestic")).not.toThrow();
  });
  it("invalid weight throws even for remote overnight", () => {
    expect(() => quoteShipping(cart(0), "overnight", "remote")).toThrow(RangeError);
  });
});
