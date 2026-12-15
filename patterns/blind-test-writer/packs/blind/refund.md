# Module: refund

Import path from your test file: `../../src/refund` (it exports the function and all types below).

## Spec

# Spec: refund calculation (Trailhead store)

`computeRefund(order, request)` decides whether a return is accepted and how much money goes back to the customer. All money is in integer cents.

## Rules

**R1. Return window.** Count calendar days from `order.deliveredOn` to `request.requestedOn` (both `YYYY-MM-DD`, no time zone). A request on the delivery day is day 0.
- Default window: 30 days. Day 30 is still accepted, day 31 is not.
- Members (`request.isMember = true`): 60 days.
- Reason `defective` or `wrong_item`: 90 days, member or not.
- Outside the window the result is `{ eligible: false, reason: "window_expired" }` with every amount equal to 0.

**R2. Final sale.** A line with `finalSale: true` can only be returned when the reason is `defective` or `wrong_item`. If any requested line is final sale and the reason is `changed_mind`, the result is `{ eligible: false, reason: "final_sale" }` with every amount 0. When both R1 and R2 fail, `window_expired` wins.

**R3. Invalid requests throw.** Requesting a SKU that is not in the order throws an `Error`. Requesting more units than were bought, or a quantity below 1, throws a `RangeError`.

**R4. Discount proration.** The order-level discount is shared across lines by value. For the returned units:
- `returnedGross` = sum of `unitPriceCents * qty` of the returned units
- `orderGross` = sum of `unitPriceCents * qty` of every line in the order
- `discountShare` = `order.orderDiscountCents * returnedGross / orderGross`, rounded to the nearest cent, halves rounded up
- `itemsRefundCents` = `returnedGross - discountShare`

**R5. Restocking fee.** 10% of `itemsRefundCents`, rounded to the nearest cent, halves rounded up. It is charged only when the reason is `changed_mind` and the customer is not a member. Otherwise it is 0.

**R6. Shipping.** `order.shippingPaidCents` is refunded in full when the reason is `defective` or `wrong_item`. For `changed_mind` it is 0.

**R7. Total.** `totalCents = itemsRefundCents - restockingFeeCents + shippingRefundCents`. An eligible result has no `reason`.

## Examples

Given an order delivered on 2026-03-01 with one jacket at 20000 x 1 and socks at 1500 x 2, a 2300 order discount and 899 shipping,
when a non-member returns the jacket for `changed_mind` on 2026-03-31,
then it is eligible, `itemsRefundCents` = 20000 - 2000 = 18000, `restockingFeeCents` = 1800, `shippingRefundCents` = 0, `totalCents` = 16200.

Given the same order, when the same request is made on 2026-04-01, then the result is `window_expired`.


## Public types (src/refund.types.ts)

```ts
export interface OrderLine {
  sku: string;
  unitPriceCents: number;
  qty: number;
  finalSale?: boolean;
}

export interface Order {
  id: string;
  /** YYYY-MM-DD */
  deliveredOn: string;
  lines: OrderLine[];
  orderDiscountCents: number;
  shippingPaidCents: number;
}

export type ReturnReason = "changed_mind" | "defective" | "wrong_item";

export interface ReturnRequest {
  lines: { sku: string; qty: number }[];
  reason: ReturnReason;
  /** YYYY-MM-DD */
  requestedOn: string;
  isMember: boolean;
}

export interface RefundResult {
  eligible: boolean;
  reason?: "window_expired" | "final_sale";
  itemsRefundCents: number;
  restockingFeeCents: number;
  shippingRefundCents: number;
  totalCents: number;
}

/** Implemented in src/refund.ts */
export declare function computeRefund(order: Order, request: ReturnRequest): RefundResult;
```