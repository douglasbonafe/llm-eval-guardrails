import type { ApplyCouponInput, CouponResult } from "./coupon.types";
export type * from "./coupon.types";

export function applyCoupon(input: ApplyCouponInput): CouponResult {
  const fullSubtotal = input.lines.reduce((s, l) => s + l.priceCents * l.qty, 0);
  const eligibleSubtotal = input.lines.filter((l) => !l.onSale).reduce((s, l) => s + l.priceCents * l.qty, 0);
  const fail = (reason: "unknown_code" | "expired" | "not_stackable" | "below_minimum"): CouponResult => ({
    ok: false,
    reason,
    discountCents: 0,
    totalCents: fullSubtotal,
  });

  const typed = input.typedCode.trim().toLowerCase();
  const coupon = input.catalog.find((c) => c.code.toLowerCase() === typed);
  if (!coupon) return fail("unknown_code");
  if (input.appliedCodes.length > 0) return fail("not_stackable");
  if (input.today > coupon.expiresOn) return fail("expired");
  if (eligibleSubtotal < coupon.minSubtotalCents) return fail("below_minimum");

  let discount =
    coupon.kind === "percent"
      ? Math.floor((eligibleSubtotal * coupon.value) / 100 + 0.5)
      : Math.min(coupon.value, eligibleSubtotal);
  if (coupon.maxDiscountCents !== undefined) discount = Math.min(discount, coupon.maxDiscountCents);

  return { ok: true, code: coupon.code, discountCents: discount, totalCents: fullSubtotal - discount };
}
