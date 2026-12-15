import type { LlmSpan } from "./span";

/**
 * FNV-1a 32-bit hash of a string, mapped to [0, 1). Sampling on a hash of the
 * trace id (instead of Math.random) makes the decision reproducible and the same
 * in every service that sees the trace, which is what tail-based sampling needs.
 */
export function hashToUnit(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

export type SampleReason =
  | "error"
  | "negative-feedback"
  | "guardrail-flag"
  | "watched-prompt-version"
  | "base-rate"
  | "budget-exhausted"
  | "not-sampled";

export interface SamplingDecision {
  sampled: boolean;
  reason: SampleReason;
}

export interface SamplerOptions {
  /** Fraction of ordinary traffic sent to evaluation, 0..1. */
  baseRate: number;
  /**
   * Per-segment overrides. Small segments need a higher rate to get enough
   * evaluations per hour to detect anything (see the benchmark).
   */
  segmentRates?: Record<string, number>;
  /** Prompt versions evaluated at 100% (a fresh rollout, a canary). */
  watchedPromptVersions?: string[];
  /**
   * Maximum evaluations per budget window. Forced samples count against it too,
   * so a bad deploy that floods errors cannot turn into an unbounded judge bill.
   */
  maxPerWindow?: number;
  /** Budget window length in ms. Default one hour. */
  windowMs?: number;
}

/**
 * Decides which production spans get evaluated. Order matters: the spans most
 * likely to be bad (errors, thumbs-down, guardrail hits, new prompt versions) are
 * always taken; the rest is a uniform hash sample, so the base-rate stream stays
 * an unbiased estimate of quality. Keep the two apart when computing rates.
 */
export class Sampler {
  private windowStart = -Infinity;
  private usedInWindow = 0;
  private readonly windowMs: number;

  constructor(private readonly opts: SamplerOptions) {
    if (opts.baseRate < 0 || opts.baseRate > 1) throw new Error("baseRate must be in [0, 1]");
    this.windowMs = opts.windowMs ?? 3_600_000;
  }

  decide(span: LlmSpan): SamplingDecision {
    const forced = this.forcedReason(span);
    const rate = this.opts.segmentRates?.[span.segment] ?? this.opts.baseRate;
    const wanted = forced ?? (hashToUnit(span.traceId) < rate ? "base-rate" : undefined);
    if (!wanted) return { sampled: false, reason: "not-sampled" };
    if (!this.takeBudget(span.startTimeMs)) return { sampled: false, reason: "budget-exhausted" };
    return { sampled: true, reason: wanted };
  }

  private forcedReason(span: LlmSpan): SampleReason | undefined {
    if (span.errorType) return "error";
    if (span.userFeedback === "negative") return "negative-feedback";
    if (span.guardrailFlags && span.guardrailFlags.length > 0) return "guardrail-flag";
    if (this.opts.watchedPromptVersions?.includes(span.promptVersion)) return "watched-prompt-version";
    return undefined;
  }

  private takeBudget(timeMs: number): boolean {
    if (this.opts.maxPerWindow === undefined) return true;
    if (timeMs - this.windowStart >= this.windowMs) {
      this.windowStart = timeMs - (timeMs % this.windowMs);
      this.usedInWindow = 0;
    }
    if (this.usedInWindow >= this.opts.maxPerWindow) return false;
    this.usedInWindow++;
    return true;
  }
}
