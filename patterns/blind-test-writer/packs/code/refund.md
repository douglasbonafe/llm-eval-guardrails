# Module: refund

Import path from your test file: `../../src/refund` (it exports the function and all types below).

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

## Implementation (src/refund.ts)

```ts
import type { Order, RefundResult, ReturnRequest } from "./refund.types";
export type * from "./refund.types";

const DAY_MS = 86_400_000;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

function rejected(reason: "window_expired" | "final_sale"): RefundResult {
  return { eligible: false, reason, itemsRefundCents: 0, restockingFeeCents: 0, shippingRefundCents: 0, totalCents: 0 };
}

export function computeRefund(order: Order, request: ReturnRequest): RefundResult {
  const faultReason = request.reason === "defective" || request.reason === "wrong_item";

  let returnedGross = 0;
  let hasFinalSale = false;
  for (const req of request.lines) {
    const line = order.lines.find((l) => l.sku === req.sku);
    if (!line) throw new Error(`SKU ${req.sku} is not in order ${order.id}`);
    if (!Number.isInteger(req.qty) || req.qty < 1) throw new RangeError(`invalid qty for ${req.sku}`);
    if (line.finalSale) hasFinalSale = true;
    returnedGross += line.unitPriceCents * req.qty;
  }

  const windowDays = faultReason ? 90 : 30;
  const age = daysBetween(order.deliveredOn, request.requestedOn);
  if (age >= windowDays) return rejected("window_expired");
  if (hasFinalSale) return rejected("final_sale");

  const orderGross = order.lines.reduce((sum, l) => sum + l.unitPriceCents * l.qty, 0);
  const discountShare = orderGross === 0 ? 0 : Math.floor((order.orderDiscountCents * returnedGross) / orderGross);
  const itemsRefundCents = returnedGross - discountShare;

  const restockingFeeCents = request.reason === "changed_mind" ? roundHalfUp(itemsRefundCents * 0.1) : 0;
  const shippingRefundCents = order.shippingPaidCents;

  return {
    eligible: true,
    itemsRefundCents,
    restockingFeeCents,
    shippingRefundCents,
    totalCents: itemsRefundCents - restockingFeeCents + shippingRefundCents,
  };
}
```