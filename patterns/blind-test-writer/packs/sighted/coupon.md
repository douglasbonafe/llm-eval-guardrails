# Module: coupon

Import path from your test file: `../../src/coupon` (it exports the function and all types below).

## Spec

# Spec: coupon application (Trailhead store)

`applyCoupon(input)` checks a coupon code typed by the customer against the coupon catalog and returns the discount. All money is in integer cents, dates are `YYYY-MM-DD`.

## Rules

**C1. Code lookup.** The typed code is matched against `catalog[].code` ignoring case and leading or trailing spaces. No match gives `{ ok: false, reason: "unknown_code" }`.

**C2. Expiry.** A coupon is valid up to and including `expiresOn`. If `today` is after `expiresOn`, the result is `{ ok: false, reason: "expired" }`.

**C3. No stacking.** Only one coupon per cart. If `appliedCodes` is not empty, the result is `{ ok: false, reason: "not_stackable" }`.

**C4. Sale items are excluded.** Lines with `onSale: true` never receive a discount. The **eligible subtotal** is the sum of `priceCents * qty` over lines that are not on sale.

**C5. Minimum spend.** The eligible subtotal must be at least `minSubtotalCents` (inclusive). Otherwise `{ ok: false, reason: "below_minimum" }`. Sale items do not count toward the minimum.

**C6. Discount amount.**
- `percent`: `value` percent of the eligible subtotal, rounded to the nearest cent, halves rounded up.
- `fixed`: `value` cents, but never more than the eligible subtotal.
- If `maxDiscountCents` is set, the discount is capped at it.

**C7. Result.** On success: `{ ok: true, code, discountCents, totalCents }`, where `code` is the catalog's spelling and `totalCents` is the full cart subtotal (sale items included) minus the discount. On failure `discountCents` is 0 and `totalCents` is the full cart subtotal.

**C8. Check order.** When several checks fail, report the first one in this order: `unknown_code`, `not_stackable`, `expired`, `below_minimum`.

## Example

Given a cart with a tent at 30000 x 1 (not on sale) and a stove at 8000 x 1 on sale, and the coupon `TRAIL15` (15 percent, minimum 25000, cap 4000, expires 2026-06-30),
when the customer types ` trail15 ` on 2026-06-30 with no other coupon applied,
then the result is ok with `code` "TRAIL15", `discountCents` 4000 (15% of 30000 is 4500, capped) and `totalCents` 34000.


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