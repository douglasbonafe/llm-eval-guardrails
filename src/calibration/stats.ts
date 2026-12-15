/**
 * Agreement statistics for checking an LLM judge against human labels.
 * Pure functions, no dependencies, so every number in a calibration report can be
 * re-derived by hand from the confusion matrix.
 */

export type KappaWeights = "unweighted" | "linear" | "quadratic";

/** Square confusion matrix: rows are rater A's category, columns rater B's. */
export function confusionMatrix<T>(a: readonly T[], b: readonly T[], categories: readonly T[]): number[][] {
  if (a.length !== b.length) throw new Error(`Rater arrays differ in length: ${a.length} vs ${b.length}`);
  const index = new Map(categories.map((c, i) => [c, i] as const));
  const m = categories.map(() => categories.map(() => 0));
  for (let i = 0; i < a.length; i++) {
    const r = index.get(a[i]);
    const c = index.get(b[i]);
    if (r === undefined || c === undefined) {
      throw new Error(`Value outside the categories at position ${i}: ${String(a[i])} / ${String(b[i])}`);
    }
    m[r][c]++;
  }
  return m;
}

/**
 * Cohen's kappa from a confusion matrix. With weights, categories are treated as
 * ordered and disagreements are penalized by distance (linear) or squared distance
 * (quadratic). Returns NaN when chance disagreement is zero (both raters used a
 * single, identical category): agreement is then undefined, not perfect.
 */
export function kappaFromMatrix(m: readonly (readonly number[])[], weights: KappaWeights = "unweighted"): number {
  const k = m.length;
  const n = m.reduce((s, row) => s + row.reduce((x, y) => x + y, 0), 0);
  if (n === 0) return NaN;
  const rows = m.map((row) => row.reduce((x, y) => x + y, 0));
  const cols = m[0].map((_, j) => m.reduce((s, row) => s + row[j], 0));
  const w = (i: number, j: number): number => {
    if (weights === "unweighted") return i === j ? 0 : 1;
    const d = Math.abs(i - j) / Math.max(1, k - 1);
    return weights === "linear" ? d : d * d;
  };
  let observed = 0;
  let expected = 0;
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      observed += w(i, j) * m[i][j];
      expected += (w(i, j) * rows[i] * cols[j]) / n;
    }
  }
  if (expected === 0) return NaN;
  return 1 - observed / expected;
}

export function cohenKappa<T>(
  a: readonly T[],
  b: readonly T[],
  categories: readonly T[],
  weights: KappaWeights = "unweighted",
): number {
  return kappaFromMatrix(confusionMatrix(a, b, categories), weights);
}

/** Share of items where both raters gave exactly the same value. */
export function exactAgreement<T>(a: readonly T[], b: readonly T[]): number {
  if (a.length !== b.length) throw new Error(`Rater arrays differ in length: ${a.length} vs ${b.length}`);
  if (a.length === 0) return NaN;
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

/** Ranks with ties given their average rank (1-based). */
export function averageRanks(x: readonly number[]): number[] {
  const order = x.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
  const ranks = new Array<number>(x.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let t = i; t <= j; t++) ranks[order[t][1]] = avg;
    i = j + 1;
  }
  return ranks;
}

export function pearson(x: readonly number[], y: readonly number[]): number {
  if (x.length !== y.length) throw new Error(`Arrays differ in length: ${x.length} vs ${y.length}`);
  const n = x.length;
  if (n < 2) return NaN;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return NaN;
  return sxy / Math.sqrt(sxx * syy);
}

/** Spearman's rho: Pearson correlation of the average ranks (handles ties). */
export function spearman(x: readonly number[], y: readonly number[]): number {
  return pearson(averageRanks(x), averageRanks(y));
}

/** Small seeded PRNG (mulberry32) so bootstrap intervals are reproducible in CI. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval {
  low: number;
  high: number;
}

/**
 * Percentile bootstrap interval for a statistic over items. When `clusters` is
 * given, whole clusters are resampled (e.g. every summary of the same source
 * article together), so correlated items do not make the interval look tighter
 * than it is. Resamples where the statistic is NaN are dropped.
 */
export function bootstrapInterval(
  n: number,
  statistic: (indices: number[]) => number,
  opts: { iterations?: number; seed?: number; level?: number; clusters?: readonly string[] } = {},
): Interval {
  const iterations = opts.iterations ?? 1000;
  const level = opts.level ?? 0.95;
  const rand = seededRandom(opts.seed ?? 1);
  let groups: number[][];
  if (opts.clusters) {
    if (opts.clusters.length !== n) throw new Error("clusters must have one entry per item");
    const byKey = new Map<string, number[]>();
    opts.clusters.forEach((c, i) => {
      const g = byKey.get(c);
      if (g) g.push(i);
      else byKey.set(c, [i]);
    });
    groups = [...byKey.values()];
  } else {
    groups = Array.from({ length: n }, (_, i) => [i]);
  }
  const stats: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const idx: number[] = [];
    for (let g = 0; g < groups.length; g++) idx.push(...groups[Math.floor(rand() * groups.length)]);
    const v = statistic(idx);
    if (!Number.isNaN(v)) stats.push(v);
  }
  if (stats.length === 0) return { low: NaN, high: NaN };
  stats.sort((p, q) => p - q);
  const q = (p: number) => stats[Math.min(stats.length - 1, Math.max(0, Math.floor(p * (stats.length - 1))))];
  return { low: q((1 - level) / 2), high: q(1 - (1 - level) / 2) };
}

/** Landis & Koch (1977) labels. A convention for talking about kappa, not a law. */
export function describeKappa(k: number): string {
  if (Number.isNaN(k)) return "undefined";
  if (k < 0) return "worse than chance";
  if (k <= 0.2) return "slight";
  if (k <= 0.4) return "fair";
  if (k <= 0.6) return "moderate";
  if (k <= 0.8) return "substantial";
  return "almost perfect";
}
