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
  if (tier === "overnight" && remote) {
    return { available: false, costCents: 0, freeShipping: false, etaBusinessDays: 0 };
  }

  const eta = ETA[tier] + (remote ? 2 : 0);

  const free = tier === "standard" && !remote && cart.subtotalCents >= FREE_THRESHOLD_CENTS && !cart.oversized;
  if (free) return { available: true, costCents: 0, freeShipping: true, etaBusinessDays: eta };

  const steps = Math.max(0, Math.ceil((cart.weightGrams - 2000) / 1000));
  let cost = BASE[tier] + steps * PER_STEP[tier];
  if (remote) cost = Math.floor(cost * 1.5 + 0.5);
  if (cart.oversized) cost += OVERSIZED_CENTS;

  return { available: true, costCents: cost, freeShipping: false, etaBusinessDays: eta };
}
