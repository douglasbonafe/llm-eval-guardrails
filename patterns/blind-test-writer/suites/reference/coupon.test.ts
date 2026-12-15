import { describe, expect, it } from "vitest";
import { applyCoupon, type ApplyCouponInput, type Coupon } from "../../src/coupon";

const pct: Coupon = { code: "TRAIL15", kind: "percent", value: 15, minSubtotalCents: 25000, expiresOn: "2026-06-30", maxDiscountCents: 4000 };
const fixed: Coupon = { code: "TENOFF", kind: "fixed", value: 5000, minSubtotalCents: 0, expiresOn: "2026-12-31" };
const base = (p: Partial<ApplyCouponInput>): ApplyCouponInput => ({
  typedCode: "TRAIL15",
  catalog: [pct, fixed],
  lines: [{ sku: "tent", priceCents: 20000, qty: 1, onSale: false }],
  appliedCodes: [],
  today: "2026-06-01",
  ...p,
});

describe("coupon reference", () => {
  it("valid on the expiry day", () => {
    expect(applyCoupon(base({ lines: [{ sku: "tent", priceCents: 30000, qty: 1, onSale: false }], today: "2026-06-30" })).ok).toBe(true);
  });
  it("sale items do not count toward the minimum", () => {
    const r = applyCoupon(base({ lines: [{ sku: "tent", priceCents: 20000, qty: 1, onSale: false }, { sku: "stove", priceCents: 8000, qty: 1, onSale: true }] }));
    expect(r.ok).toBe(false);
  });
  it("percent ignores sale items", () => {
    const r = applyCoupon(base({ catalog: [{ ...pct, minSubtotalCents: 0, maxDiscountCents: undefined }], lines: [{ sku: "tent", priceCents: 10000, qty: 1, onSale: false }, { sku: "stove", priceCents: 8000, qty: 1, onSale: true }] }));
    expect(r.discountCents).toBe(1500);
  });
  it("applies the cap", () => {
    expect(applyCoupon(base({ lines: [{ sku: "tent", priceCents: 30000, qty: 1, onSale: false }] })).discountCents).toBe(4000);
  });
  it("matches case-insensitively with spaces", () => {
    expect(applyCoupon(base({ typedCode: " tenoff " })).ok).toBe(true);
  });
  it("fixed never exceeds eligible subtotal", () => {
    expect(applyCoupon(base({ typedCode: "TENOFF", lines: [{ sku: "cap", priceCents: 3000, qty: 1, onSale: false }] })).discountCents).toBe(3000);
  });
  it("rejects stacking", () => {
    expect(applyCoupon(base({ typedCode: "TENOFF", appliedCodes: ["OTHER"] }))).toMatchObject({ ok: false, reason: "not_stackable" });
  });
});
