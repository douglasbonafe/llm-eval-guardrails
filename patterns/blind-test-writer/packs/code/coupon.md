# Module: coupon

Import path from your test file: `../../src/coupon` (it exports the function and all types below).

## Public types (src/coupon.types.ts)

```ts
export interface CartLine {
  sku: string;
  priceCents: number;
  qty: number;
  onSale: boolean;
}

export interface Coupon {
  code: string;
  kind: "percent" | "fixed";
  /** percent: 1-100. fixed: cents */
  value: number;
  minSubtotalCents: number;
  /** YYYY-MM-DD, inclusive */
  expiresOn: string;
  maxDiscountCents?: number;
}

export interface ApplyCouponInput {
  typedCode: string;
  catalog: Coupon[];
  lines: CartLine[];
  /** Codes already applied to this cart */
  appliedCodes: string[];
  /** YYYY-MM-DD */
  today: string;
}

export type CouponResult =
  | { ok: true; code: string; discountCents: number; totalCents: number }
  | { ok: false; reason: "unknown_code" | "expired" | "not_stackable" | "below_minimum"; discountCents: 0; totalCents: number };

/** Implemented in src/coupon.ts */
export declare function applyCoupon(input: ApplyCouponInput): CouponResult;
```

## Implementation (src/coupon.ts)

```ts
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

  const typed = input.typedCode;
  const coupon = input.catalog.find((c) => c.code === typed);
  if (!coupon) return fail("unknown_code");
  if (input.today >= coupon.expiresOn) return fail("expired");
  if (fullSubtotal < coupon.minSubtotalCents) return fail("below_minimum");

  let discount =
    coupon.kind === "percent"
      ? Math.floor((fullSubtotal * coupon.value) / 100 + 0.5)
      : coupon.value;

  return { ok: true, code: coupon.code, discountCents: discount, totalCents: fullSubtotal - discount };
}
```