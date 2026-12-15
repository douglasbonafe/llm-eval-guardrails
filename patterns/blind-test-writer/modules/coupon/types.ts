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
