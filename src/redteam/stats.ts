/** Wilson score interval for a binomial proportion. Small samples need it: 38/40 is not "95%" flat. */
export function wilson(successes: number, n: number, z = 1.96): { rate: number; low: number; high: number } {
  if (n === 0) return { rate: 0, low: 0, high: 0 };
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { rate: p, low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

export function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}
