import { cosineSimilarity } from "../providers/embeddings/base";
import type { EmbeddingProvider } from "../types";

/** Collapse whitespace and case so "April 2" and "april 2\n" count as the same output. */
export function normalizeOutput(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface DiversityStats {
  runs: number;
  /** Number of distinct outputs after normalization. */
  distinct: number;
  /** Share of runs that produced the most common output (1 = fully repeatable). */
  modalShare: number;
  modalOutput: string;
  /** Share of runs whose raw output is byte-identical to the first run (what a snapshot test checks). */
  identicalToFirst: number;
  /** Mean pairwise cosine similarity of output embeddings, when an embedding provider is given. */
  meanPairwiseSimilarity?: number;
}

/** How much do repeated outputs differ from each other? */
export async function outputDiversity(outputs: string[], embeddings?: EmbeddingProvider): Promise<DiversityStats> {
  if (outputs.length === 0) throw new RangeError("outputDiversity needs at least one output");
  const counts = new Map<string, number>();
  for (const o of outputs) {
    const k = normalizeOutput(o);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let modalOutput = "";
  let modalCount = 0;
  for (const [k, c] of counts) {
    if (c > modalCount) {
      modalOutput = k;
      modalCount = c;
    }
  }
  const stats: DiversityStats = {
    runs: outputs.length,
    distinct: counts.size,
    modalShare: modalCount / outputs.length,
    modalOutput,
    identicalToFirst: outputs.filter((o) => o === outputs[0]).length / outputs.length,
  };
  if (embeddings && outputs.length > 1) {
    const vecs = await embeddings.embed(outputs);
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < vecs.length; i++) {
      for (let j = i + 1; j < vecs.length; j++) {
        sum += cosineSimilarity(vecs[i], vecs[j]);
        pairs++;
      }
    }
    stats.meanPairwiseSimilarity = sum / pairs;
  }
  return stats;
}
