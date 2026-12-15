/**
 * Detectors for "the failure rate went up" over a stream of pass/fail
 * evaluations. Each update is one evaluated production answer.
 */

export interface DetectorState {
  alarm: boolean;
  /** The detector's running statistic (CUSUM sum, or failures in the window). */
  statistic: number;
  /** Evaluations seen since the last reset. */
  n: number;
}

export interface Detector {
  readonly name: string;
  update(failed: boolean): DetectorState;
  reset(): void;
}

/**
 * Bernoulli CUSUM (Page, 1954; Reynolds & Stoumbos, 1999).
 *
 * p0 is the failure rate you accept, p1 the rate you want to catch fast. Each
 * evaluation adds its log-likelihood ratio:
 *   failed:  ln(p1 / p0)                 (a big step up)
 *   passed:  ln((1 - p1) / (1 - p0))     (a small step down)
 * The sum is floored at 0 and alarms when it crosses h. Under p0 it hovers near
 * zero; under p1 it climbs steadily. h trades detection speed against false
 * alarms and should be calibrated (see calibrateCusumThreshold), not guessed.
 */
export class BernoulliCusum implements Detector {
  readonly name: string;
  private s = 0;
  private n = 0;
  readonly upStep: number;
  readonly downStep: number;

  constructor(
    readonly p0: number,
    readonly p1: number,
    readonly h: number,
  ) {
    if (!(p0 > 0 && p0 < 1 && p1 > 0 && p1 < 1)) throw new Error("p0 and p1 must be in (0, 1)");
    if (p1 <= p0) throw new Error("p1 must be greater than p0");
    if (h <= 0) throw new Error("h must be positive");
    this.upStep = Math.log(p1 / p0);
    this.downStep = Math.log((1 - p1) / (1 - p0));
    this.name = `cusum(p0=${p0}, p1=${p1}, h=${round(h)})`;
  }

  update(failed: boolean): DetectorState {
    this.n++;
    this.s = Math.max(0, this.s + (failed ? this.upStep : this.downStep));
    return { alarm: this.s >= this.h, statistic: this.s, n: this.n };
  }

  reset(): void {
    this.s = 0;
    this.n = 0;
  }
}

/**
 * The dashboard alert most teams write first: "failure rate over the last W
 * evaluations is above X". With `step` = W it becomes the hourly or daily batch
 * check ("alert if this hour's failure rate > 10%").
 */
export class WindowRateDetector implements Detector {
  readonly name: string;
  // Ring buffer: O(1) per update, so the benchmark can push millions of evaluations.
  private readonly buf: Uint8Array;
  private head = 0;
  private filled = 0;
  private failures = 0;
  private n = 0;

  constructor(
    readonly window: number,
    /** Alarm when failures in the window exceed this count. */
    readonly maxFailures: number,
    /** Check every `step` evaluations once the window is full. 1 = rolling. */
    readonly step = 1,
  ) {
    if (window < 1 || step < 1) throw new Error("window and step must be >= 1");
    this.buf = new Uint8Array(window);
    this.name = `window(W=${window}, alarm if failures > ${maxFailures}, every ${step})`;
  }

  update(failed: boolean): DetectorState {
    this.n++;
    if (this.filled === this.window) this.failures -= this.buf[this.head];
    else this.filled++;
    this.buf[this.head] = failed ? 1 : 0;
    this.failures += this.buf[this.head];
    this.head = (this.head + 1) % this.window;
    const full = this.filled === this.window;
    const checkNow = this.step === 1 || this.n % this.step === 0;
    return { alarm: full && checkNow && this.failures > this.maxFailures, statistic: this.failures, n: this.n };
  }

  reset(): void {
    this.buf.fill(0);
    this.head = 0;
    this.filled = 0;
    this.failures = 0;
    this.n = 0;
  }
}

/** Seeded PRNG (mulberry32). Same seed, same stream, on every machine. */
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

/**
 * Run length until the first alarm on a stream with a constant failure rate.
 * Capped at maxSteps (returns maxSteps when it never alarms).
 */
export function runLength(detector: Detector, failRate: number, rand: () => number, maxSteps: number): number {
  detector.reset();
  for (let i = 1; i <= maxSteps; i++) {
    if (detector.update(rand() < failRate).alarm) return i;
  }
  return maxSteps;
}

/**
 * Average run length under p0 (mean evaluations between false alarms), by
 * Monte Carlo. Runs are capped at `cap`, so a result near `cap` is a lower bound.
 */
export function estimateArl0(make: () => Detector, p0: number, opts: { runs: number; seed: number; cap: number }): number {
  const rand = mulberry32(opts.seed);
  let total = 0;
  for (let r = 0; r < opts.runs; r++) total += runLength(make(), p0, rand, opts.cap);
  return total / opts.runs;
}

/**
 * Smallest CUSUM threshold h whose simulated ARL0 reaches `targetArl0`
 * evaluations, by bisection. This is how you turn "at most about one false
 * alarm a month" into a number the detector can use.
 */
export function calibrateCusumThreshold(
  p0: number,
  p1: number,
  targetArl0: number,
  opts: { runs: number; seed: number; lo?: number; hi?: number; iterations?: number },
): number {
  let lo = opts.lo ?? 0.5;
  let hi = opts.hi ?? 20;
  const cap = targetArl0 * 20;
  for (let i = 0; i < (opts.iterations ?? 18); i++) {
    const mid = (lo + hi) / 2;
    const arl = estimateArl0(() => new BernoulliCusum(p0, p1, mid), p0, { runs: opts.runs, seed: opts.seed, cap });
    if (arl >= targetArl0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Smallest failure-count threshold for a rolling window whose simulated ARL0
 * reaches `targetArl0`. Window thresholds are integers, so the achieved ARL0 is
 * usually above the target (the window gets a slightly easier false-alarm budget).
 */
export function calibrateWindowThreshold(
  window: number,
  p0: number,
  targetArl0: number,
  opts: { runs: number; seed: number; step?: number },
): number {
  const cap = targetArl0 * 20;
  for (let k = Math.ceil(window * p0); k < window; k++) {
    const arl = estimateArl0(() => new WindowRateDetector(window, k, opts.step ?? 1), p0, { runs: opts.runs, seed: opts.seed, cap });
    if (arl >= targetArl0) return k;
  }
  return window - 1;
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
