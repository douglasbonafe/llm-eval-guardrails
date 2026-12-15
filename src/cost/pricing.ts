import { readFileSync } from "node:fs";

/** Token counts for one model call. */
export interface TokenUsage {
  /** Uncached input tokens. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens served from the provider's prompt cache. */
  cacheReadTokens?: number;
}

/** Price tier that applies when a request's prompt is above a size threshold. */
export interface LongContextPrice {
  /** The tier applies when input + cache-read tokens exceed this number. */
  aboveInputTokens: number;
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok?: number;
}

/** List price of one model, per million tokens. */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  /** Defaults to the input price when the provider has no cache discount. */
  cacheReadPerMTok?: number;
  longContext?: LongContextPrice;
}

/**
 * A dated price list. Keep the source URL and the date: a cost test is only as
 * good as the prices it reads, and prices change.
 */
export interface PriceTable {
  currency: string;
  source: string;
  retrievedAt: string;
  models: Record<string, ModelPrice>;
}

export function loadPriceTable(path: string): PriceTable {
  const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PriceTable>;
  if (!raw.currency || !raw.source || !raw.retrievedAt || !raw.models || Object.keys(raw.models).length === 0) {
    throw new Error(`${path}: a price table needs currency, source, retrievedAt and at least one model`);
  }
  for (const [model, p] of Object.entries(raw.models)) {
    for (const k of ["inputPerMTok", "outputPerMTok"] as const) {
      if (typeof p[k] !== "number" || !(p[k] >= 0)) throw new Error(`${path}: ${model}.${k} must be a number >= 0`);
    }
  }
  return raw as PriceTable;
}

/**
 * Price for a model. An unknown model throws instead of costing zero: a cost
 * test that silently prices a new model at $0 always passes.
 */
export function priceOf(table: PriceTable, model: string): ModelPrice {
  const p = table.models[model];
  if (!p) {
    throw new Error(`No price for model "${model}" in the price table (${table.source}, ${table.retrievedAt}). Add it before testing cost.`);
  }
  return p;
}

/** Cost of one call, in the table's currency. */
export function costOf(usage: TokenUsage, price: ModelPrice): number {
  const cacheRead = usage.cacheReadTokens ?? 0;
  const promptSize = usage.inputTokens + cacheRead;
  const tier = price.longContext && promptSize > price.longContext.aboveInputTokens ? price.longContext : price;
  const cacheRate = tier.cacheReadPerMTok ?? tier.inputPerMTok;
  return (usage.inputTokens * tier.inputPerMTok + usage.outputTokens * tier.outputPerMTok + cacheRead * cacheRate) / 1_000_000;
}
