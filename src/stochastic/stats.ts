/**
 * Small, dependency-free statistics for repeated LLM runs.
 *
 * Everything here is about one question: a case passed k times out of n runs,
 * what can we honestly say about its true pass rate? All functions are pure and
 * covered by exact-value tests in tests/unit/stochastic-stats.test.ts.
 */

/** Inverse of the standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError(`normalQuantile needs 0 < p < 1, got ${p}`);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Two-sided z for a confidence level, e.g. 0.95 gives 1.95996. */
export function zForConfidence(confidence: number): number {
  checkProb(confidence, "confidence");
  return normalQuantile(1 - (1 - confidence) / 2);
}

export interface Interval {
  /** Observed rate k/n. */
  rate: number;
  lower: number;
  upper: number;
  confidence: number;
  method: "wilson" | "clopper-pearson";
}

/**
 * Wilson score interval for a binomial proportion. Behaves well at small n and
 * at rates near 0 or 1, where the textbook p ± z·sqrt(p(1-p)/n) interval collapses
 * to zero width (10/10 passes would "prove" a 100% pass rate).
 */
export function wilsonInterval(passes: number, runs: number, confidence = 0.95): Interval {
  checkCounts(passes, runs);
  const z = zForConfidence(confidence);
  const p = passes / runs;
  const z2 = z * z;
  const denom = 1 + z2 / runs;
  const center = (p + z2 / (2 * runs)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / runs + z2 / (4 * runs * runs))) / denom;
  return {
    rate: p,
    lower: passes === 0 ? 0 : Math.max(0, center - half),
    upper: passes === runs ? 1 : Math.min(1, center + half),
    confidence,
    method: "wilson",
  };
}

/**
 * Clopper-Pearson "exact" interval: inverts the binomial test, so its coverage is
 * never below the nominal level. More conservative than Wilson.
 */
export function clopperPearsonInterval(passes: number, runs: number, confidence = 0.95): Interval {
  checkCounts(passes, runs);
  const alpha = 1 - confidence;
  // lower: the p where P(X >= k | p) = alpha/2 ; upper: the p where P(X <= k | p) = alpha/2
  const lower = passes === 0 ? 0 : bisect((p) => 1 - binomialCdf(passes - 1, runs, p) - alpha / 2);
  const upper = passes === runs ? 1 : bisect((p) => alpha / 2 - binomialCdf(passes, runs, p));
  return { rate: passes / runs, lower, upper, confidence, method: "clopper-pearson" };
}

/** P(X <= k) for X ~ Binomial(n, p), summed in log space. */
export function binomialCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  let sum = 0;
  for (let i = 0; i <= k; i++) sum += Math.exp(logChoose(n, i) + i * Math.log(p) + (n - i) * Math.log(1 - p));
  return Math.min(1, sum);
}

/**
 * How many consecutive passing runs are needed to claim, at the given confidence,
 * that the failure rate is below `maxFailureRate`. Solves (1 - f)^n <= 1 - confidence.
 * At 95% this is the "rule of three": n ≈ 3 / f.
 */
export function runsForZeroFailures(maxFailureRate: number, confidence = 0.95): number {
  checkProb(maxFailureRate, "maxFailureRate");
  checkProb(confidence, "confidence");
  return Math.ceil(Math.log(1 - confidence) / Math.log(1 - maxFailureRate));
}

/**
 * Runs needed to estimate a pass rate near `expectedRate` within ± `margin`
 * (normal approximation, worst case at 0.5). A planning number, not a guarantee.
 */
export function runsForMargin(expectedRate: number, margin: number, confidence = 0.95): number {
  checkProb(margin, "margin");
  if (expectedRate < 0 || expectedRate > 1) throw new RangeError("expectedRate must be in [0, 1]");
  const z = zForConfidence(confidence);
  return Math.ceil((z * z * expectedRate * (1 - expectedRate)) / (margin * margin));
}

/**
 * Runs needed per evaluation to detect that a case dropped from `goodRate` to
 * `badRate` (one-sided one-sample binomial test, normal approximation).
 * alpha = chance of failing a healthy case, power = chance of catching the drop.
 */
export function runsToDetectDrop(goodRate: number, badRate: number, alpha = 0.05, power = 0.8): number {
  checkProb(goodRate, "goodRate");
  checkProb(badRate, "badRate");
  if (badRate >= goodRate) throw new RangeError("badRate must be lower than goodRate");
  const za = normalQuantile(1 - alpha);
  const zb = normalQuantile(power);
  const num = za * Math.sqrt(goodRate * (1 - goodRate)) + zb * Math.sqrt(badRate * (1 - badRate));
  return Math.ceil((num / (goodRate - badRate)) ** 2);
}

/** Probability that a build with `cases` independent cases, each passing with `rate`, is fully green. */
export function suiteGreenProbability(rate: number, cases: number): number {
  if (rate < 0 || rate > 1) throw new RangeError("rate must be in [0, 1]");
  return rate ** cases;
}

export type Verdict = "pass" | "fail" | "inconclusive";

export interface VerdictResult {
  verdict: Verdict;
  passes: number;
  runs: number;
  requiredRate: number;
  interval: Interval;
  reason: string;
}

/**
 * Three-way verdict on a repeated case. "pass" only when the whole confidence
 * interval clears `requiredRate`; "fail" when the whole interval is below it;
 * otherwise "inconclusive": run more, do not flip a coin.
 */
export function statisticalVerdict(
  passes: number,
  runs: number,
  requiredRate: number,
  opts: { confidence?: number; method?: "wilson" | "clopper-pearson" } = {},
): VerdictResult {
  checkProb(requiredRate, "requiredRate", true);
  const confidence = opts.confidence ?? 0.95;
  const interval = opts.method === "clopper-pearson" ? clopperPearsonInterval(passes, runs, confidence) : wilsonInterval(passes, runs, confidence);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const ci = `${passes}/${runs} passed, ${Math.round(confidence * 100)}% CI [${pct(interval.lower)}, ${pct(interval.upper)}]`;
  if (interval.lower >= requiredRate) return { verdict: "pass", passes, runs, requiredRate, interval, reason: `${ci} is above ${pct(requiredRate)}` };
  if (interval.upper < requiredRate) return { verdict: "fail", passes, runs, requiredRate, interval, reason: `${ci} is below ${pct(requiredRate)}` };
  return { verdict: "inconclusive", passes, runs, requiredRate, interval, reason: `${ci} straddles ${pct(requiredRate)}; more runs needed` };
}

// ---------------------------------------------------------------- helpers

function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/** Lanczos approximation of ln Γ(x), x > 0. */
export function logGamma(x: number): number {
  const g = 7;
  const coef = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = coef[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += coef[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Root of a function that is increasing in p on (0, 1). */
function bisect(f: (p: number) => number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function checkCounts(passes: number, runs: number): void {
  if (!Number.isInteger(runs) || runs <= 0) throw new RangeError(`runs must be a positive integer, got ${runs}`);
  if (!Number.isInteger(passes) || passes < 0 || passes > runs) throw new RangeError(`passes must be an integer in [0, runs], got ${passes}`);
}

function checkProb(x: number, name: string, inclusive = false): void {
  const ok = inclusive ? x >= 0 && x <= 1 : x > 0 && x < 1;
  if (!ok) throw new RangeError(`${name} must be in ${inclusive ? "[0, 1]" : "(0, 1)"}, got ${x}`);
}
