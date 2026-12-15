/**
 * Run one case many times and judge the distribution, not a single sample.
 */
import type { AssertionResult, ChatMessage, CompletionResult, EmbeddingProvider, EvalCase, Judge, LLMProvider } from "../types";
import { outputDiversity, type DiversityStats } from "./diversity";
import { statisticalVerdict, type VerdictResult } from "./stats";

/**
 * How to set the seed across repeated calls:
 *  - "none":    no seed sent; the provider samples freely (production behavior)
 *  - "fixed":   the same seed on every call (tests whether the provider honors it)
 *  - "per-run": baseSeed + i, so a run can be replayed later from its index
 */
export type SeedStrategy = "none" | "fixed" | "per-run";

export interface RepeatOptions {
  llm: LLMProvider;
  messages: ChatMessage[];
  runs: number;
  temperature?: number;
  seedStrategy?: SeedStrategy;
  baseSeed?: number;
  model?: string;
  maxTokens?: number;
  caseId?: string;
  /** Parallel calls in flight. Default 1 (sequential). */
  concurrency?: number;
}

export interface RepeatedCall {
  index: number;
  seed?: number;
  completion?: CompletionResult;
  error?: string;
  durationMs: number;
}

export function seedFor(strategy: SeedStrategy, baseSeed: number, i: number): number | undefined {
  if (strategy === "none") return undefined;
  return strategy === "fixed" ? baseSeed : baseSeed + i;
}

/** Call the model `runs` times with the same input. Errors are kept per call, not thrown. */
export async function runRepeated(opts: RepeatOptions): Promise<RepeatedCall[]> {
  if (!Number.isInteger(opts.runs) || opts.runs < 1) throw new RangeError("runs must be a positive integer");
  const strategy = opts.seedStrategy ?? "none";
  const base = opts.baseSeed ?? 42;
  const out: RepeatedCall[] = new Array(opts.runs);
  let next = 0;
  const worker = async () => {
    while (next < opts.runs) {
      const i = next++;
      const seed = seedFor(strategy, base, i);
      const started = Date.now();
      try {
        const completion = await opts.llm.complete({
          messages: opts.messages,
          temperature: opts.temperature,
          seed,
          model: opts.model,
          maxTokens: opts.maxTokens,
          caseId: opts.caseId,
        });
        out[i] = { index: i, seed, completion, durationMs: Date.now() - started };
      } catch (e) {
        out[i] = { index: i, seed, error: (e as Error).message, durationMs: Date.now() - started };
      }
    }
  };
  const n = Math.max(1, Math.min(opts.concurrency ?? 1, opts.runs));
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

export interface RunOutcome {
  index: number;
  output: string;
  passed: boolean;
  /** Types of the assertions that failed on this run (empty when it passed). */
  failed: string[];
  error?: string;
}

export interface RepeatedCaseResult {
  caseId: string;
  runs: number;
  passes: number;
  passRate: number;
  verdict: VerdictResult;
  /** Pass rate of each assertion type, to see which check is the flaky one. */
  perAssertion: Record<string, { passes: number; runs: number }>;
  diversity: DiversityStats;
  outcomes: RunOutcome[];
}

export interface EvaluateRepeatedOptions {
  embeddings?: EmbeddingProvider;
  judge?: Judge;
  /** Minimum acceptable true pass rate. Default 0.9. */
  requiredRate?: number;
  confidence?: number;
  method?: "wilson" | "clopper-pearson";
}

/** Score every run of a case with its own assertions, then give one statistical verdict. */
export async function evaluateRepeated(c: EvalCase, calls: RepeatedCall[], opts: EvaluateRepeatedOptions = {}): Promise<RepeatedCaseResult> {
  const outcomes: RunOutcome[] = [];
  const perAssertion: Record<string, { passes: number; runs: number }> = {};
  for (const call of calls) {
    if (!call.completion) {
      outcomes.push({ index: call.index, output: "", passed: false, failed: ["error"], error: call.error });
      continue;
    }
    const results: AssertionResult[] = [];
    for (const a of c.assertions) {
      results.push(
        await a.evaluate({
          output: call.completion.text,
          context: c.context,
          embeddings: opts.embeddings,
          completion: call.completion,
          caseId: c.id,
          input: c.input,
          judge: opts.judge,
        }),
      );
    }
    for (const r of results) {
      const slot = (perAssertion[r.type] ??= { passes: 0, runs: 0 });
      slot.runs++;
      if (r.passed) slot.passes++;
    }
    const failed = results.filter((r) => !r.passed).map((r) => r.type);
    outcomes.push({ index: call.index, output: call.completion.text, passed: failed.length === 0, failed });
  }
  const passes = outcomes.filter((o) => o.passed).length;
  const runs = outcomes.length;
  return {
    caseId: c.id,
    runs,
    passes,
    passRate: passes / runs,
    verdict: statisticalVerdict(passes, runs, opts.requiredRate ?? 0.9, { confidence: opts.confidence, method: opts.method }),
    perAssertion,
    diversity: await outputDiversity(
      outcomes.map((o) => o.output),
      opts.embeddings,
    ),
    outcomes,
  };
}
