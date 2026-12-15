import type { CompletionOptions, CompletionResult, LLMProvider } from "../../types";

/** One possible answer and its probability weight at temperature 1. */
export interface WeightedAnswer {
  text: string;
  weight: number;
}

/**
 * Offline stand-in for a sampling model. Each case id maps to a set of possible
 * answers with weights. Temperature reshapes the weights the way softmax
 * temperature reshapes logits (w^(1/T)): T = 0 always picks the heaviest answer,
 * T = 1 samples the raw weights, higher T flattens them. A seed makes the draw
 * reproducible; no seed draws from Math.random, like a real API would.
 *
 * It exists to demo and test the statistics without an API key. It says nothing
 * about how any real model behaves.
 */
export class StochasticMockProvider implements LLMProvider {
  readonly name = "stochastic-mock";

  constructor(private readonly answers: Record<string, WeightedAnswer[]>) {
    for (const [id, list] of Object.entries(answers)) {
      if (list.length === 0 || list.some((a) => !(a.weight > 0))) throw new Error(`answers for "${id}" need positive weights`);
    }
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const id = options.caseId ?? "";
    const list = this.answers[id];
    if (!list) throw new Error(`StochasticMockProvider has no answers for case "${id}"`);
    const rand = options.seed === undefined ? Math.random : mulberry32(options.seed);
    const text = sample(list, options.temperature ?? 1, rand);
    return { text, model: options.model ?? "stochastic-mock" };
  }
}

export function sample(list: WeightedAnswer[], temperature: number, rand: () => number): string {
  if (temperature <= 0) return list.reduce((best, a) => (a.weight > best.weight ? a : best)).text;
  const w = list.map((a) => a.weight ** (1 / temperature));
  const total = w.reduce((s, x) => s + x, 0);
  let r = rand() * total;
  for (let i = 0; i < list.length; i++) {
    r -= w[i];
    if (r < 0) return list[i].text;
  }
  return list[list.length - 1].text;
}

/** Small, fast, seedable PRNG (public domain). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
