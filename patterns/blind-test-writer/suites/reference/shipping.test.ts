import { describe, expect, it } from "vitest";
import { quoteShipping } from "../../src/shipping";

const cart = (p = {}) => ({ subtotalCents: 4000, weightGrams: 1000, oversized: false, ...p });

describe("shipping reference", () => {
  it("free shipping at exactly 9900", () => {
    expect(quoteShipping(cart({ subtotalCents: 9900 }), "standard", "domestic").costCents).toBe(0);
  });
  it("charges a partial weight step", () => {
    expect(quoteShipping(cart({ weightGrams: 2500 }), "standard", "domestic").costCents).toBe(749);
  });
  it("no free shipping for remote", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000 }), "standard", "remote").freeShipping).toBe(false);
  });
  it("does not multiply the oversized surcharge", () => {
    // 599 * 1.5 = 898.5 -> 899, + 1000
    expect(quoteShipping(cart({ oversized: true }), "standard", "remote").costCents).toBe(1899);
  });
  it("no free shipping for oversized", () => {
    expect(quoteShipping(cart({ subtotalCents: 20000, oversized: true }), "standard", "domestic").costCents).toBe(1599);
  });
  it("adds 2 days for remote", () => {
    expect(quoteShipping(cart(), "expedited", "remote").etaBusinessDays).toBe(4);
  });
  it("overnight not offered to remote", () => {
    expect(quoteShipping(cart(), "overnight", "remote").available).toBe(false);
  });
});
