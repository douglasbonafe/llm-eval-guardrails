# Module: shipping

Import path from your test file: `../../src/shipping` (it exports the function and all types below).

## Spec

# Spec: shipping quote (Trailhead store)

`quoteShipping(cart, tier, region)` returns the shipping cost and delivery estimate shown at checkout. All money is in integer cents, weight in integer grams.

## Rules

**S1. Base price by tier.** `standard` 599, `expedited` 1499, `overnight` 2999.

**S2. Weight.** The first 2000 g are included. Every additional 1000 g, or part of 1000 g, adds 150 (`standard`), 300 (`expedited`) or 500 (`overnight`). So 2000 g adds nothing, 2001 g and 3000 g add one step, 3001 g adds two steps.

**S3. Remote regions.** For `region = "remote"` the base plus weight price is multiplied by 1.5 and rounded to the nearest cent, halves rounded up. `overnight` is not offered to remote regions: the result is `{ available: false }` with `costCents: 0`, `freeShipping: false` and `etaBusinessDays: 0`.

**S4. Oversized.** If `cart.oversized` is true, add a flat 1000 after the remote multiplier. The surcharge itself is never multiplied.

**S5. Free shipping.** Shipping costs 0 and `freeShipping` is true only when all of these hold: tier is `standard`, region is `domestic`, `cart.subtotalCents` is 9900 or more, and the cart is not oversized. The threshold is inclusive: exactly 9900 qualifies.

**S6. Delivery estimate.** `etaBusinessDays`: `standard` 5, `expedited` 2, `overnight` 1. Remote regions add 2 days. Free shipping does not change the estimate.

**S7. Validation.** `weightGrams` must be an integer greater than 0, and `subtotalCents` an integer of 0 or more. Otherwise throw a `RangeError`.

## Example

Given a domestic cart of 3500 g, subtotal 4000, not oversized, when the customer picks `expedited`, then the cost is 1499 + 2 x 300 = 2099, `freeShipping` is false and `etaBusinessDays` is 2.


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