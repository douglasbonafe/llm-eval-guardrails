# Module: shipping

Import path from your test file: `../../src/shipping` (it exports the function and all types below).

## Public types (src/shipping.types.ts)

```ts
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
```

## Implementation (src/shipping.ts)

```ts
import type { Cart, Region, ShippingQuote, Tier } from "./shipping.types";
export type * from "./shipping.types";

const BASE: Record<Tier, number> = { standard: 599, expedited: 1499, overnight: 2999 };
const PER_STEP: Record<Tier, number> = { standard: 150, expedited: 300, overnight: 500 };
const ETA: Record<Tier, number> = { standard: 5, expedited: 2, overnight: 1 };
const FREE_THRESHOLD_CENTS = 9900;
const OVERSIZED_CENTS = 1000;

export function quoteShipping(cart: Cart, tier: Tier, region: Region): ShippingQuote {
  if (!Number.isInteger(cart.weightGrams) || cart.weightGrams <= 0) throw new RangeError("weightGrams must be a positive integer");
  if (!Number.isInteger(cart.subtotalCents) || cart.subtotalCents < 0) throw new RangeError("subtotalCents must be a non-negative integer");

  const remote = region === "remote";
  if (tier === "overnight" && remote && cart.oversized) {
    return { available: false, costCents: 0, freeShipping: false, etaBusinessDays: 0 };
  }

  const eta = ETA[tier];

  const free = tier === "standard" && cart.subtotalCents > FREE_THRESHOLD_CENTS;
  if (free) return { available: true, costCents: 0, freeShipping: true, etaBusinessDays: eta };

  const steps = Math.max(0, Math.floor((cart.weightGrams - 2000) / 1000));
  let cost = BASE[tier] + steps * PER_STEP[tier];
  if (cart.oversized) cost += OVERSIZED_CENTS;
  if (remote) cost = Math.floor(cost * 1.5 + 0.5);

  return { available: true, costCents: cost, freeShipping: false, etaBusinessDays: eta };
}
```