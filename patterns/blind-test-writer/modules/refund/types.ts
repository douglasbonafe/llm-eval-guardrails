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
