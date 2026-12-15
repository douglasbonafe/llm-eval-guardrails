import { getEncoding, type Tiktoken } from "js-tiktoken";
import type { ChatMessage } from "../types";

let encoder: Tiktoken | undefined;

/**
 * Offline token estimate with the o200k_base encoding. It is an ESTIMATE for
 * any model that uses another tokenizer (Claude does): use it to see how cost
 * moves between two versions of a prompt, and use the provider's reported
 * usage, or its token-counting endpoint, for billing-grade numbers.
 */
export function estimateTokens(text: string): number {
  encoder ??= getEncoding("o200k_base");
  return encoder.encode(text).length;
}

/** Estimated input tokens for a chat request: the sum of every message's content. */
export function estimateInputTokens(messages: ChatMessage[]): number {
  return messages.reduce((n, m) => n + estimateTokens(m.content), 0);
}
