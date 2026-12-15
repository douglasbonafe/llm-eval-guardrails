export type Tier = "standard" | "expedited" | "overnight";
export type Region = "domestic" | "remote";

export interface Cart {
  /** Merchandise subtotal after discounts, in cents */
  subtotalCents: number;
  weightGrams: number;
  oversized: boolean;
}

export interface ShippingQuote {
  available: boolean;
  costCents: number;
  freeShipping: boolean;
  etaBusinessDays: number;
}

/** Implemented in src/shipping.ts */
export declare function quoteShipping(cart: Cart, tier: Tier, region: Region): ShippingQuote;
