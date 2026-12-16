/**
 * Wald's sequential probability ratio test (SPRT) for a pass rate.
 *
 * Instead of always paying for N runs, run one at a time and stop as soon as the
 * evidence is strong enough either way. A case that is clearly healthy or clearly
 * broken settles in a few runs; only the borderline ones use the full budget.
 *
 *   H_good: pass rate = goodRate   (ship it)
 *   H_bad:  pass rate = badRate    (block it)
 *
 * falsePassRate (alpha) = chance of passing a case whose true rate is badRate.
 * falseFailRate (beta)  = chance of failing a case whose true rate is goodRate.
 */
import type { Verdict } from "./stats";

export interface SprtOptions {
  goodRate: number;
  badRate: number;
  falsePassRate?: number;
  falseFailRate?: number;
  /** Hard cap. Reaching it without a decision gives "inconclusive". */
  maxRuns?: number;
}

export interface SprtState {
  verdict: Verdict | "continue";
  runs: number;
  passes: number;
  /** Log-likelihood ratio of H_good over H_bad so far. */
  llr: number;
  upper: number;
  lower: number;
}

export class SequentialPassRateTest {
  private readonly passStep: number;
  private readonly failStep: number;
  readonly upper: number;
  readonly lower: number;
  readonly maxRuns: number;
  private runs = 0;
  private passes = 0;
  private llr = 0;
  private decided: Verdict | undefined;

  constructor(opts: SprtOptions) {
    const { goodRate, badRate } = opts;
    const alpha = opts.falsePassRate ?? 0.05;
    const beta = opts.falseFailRate ?? 0.05;
    if (!(goodRate > badRate && badRate > 0 && goodRate < 1)) {
      throw new RangeError("need 0 < badRate < goodRate < 1");
    }
    for (const [n, v] of [["falsePassRate", alpha], ["falseFailRate", beta]] as const) {
      if (!(v > 0 && v < 0.5)) throw new RangeError(`${n} must be in (0, 0.5)`);
    }
    this.passStep = Math.log(goodRate / badRate);
    this.failStep = Math.log((1 - goodRate) / (1 - badRate));
    this.upper = Math.log((1 - beta) / alpha);
    this.lower = Math.log(beta / (1 - alpha));
    this.maxRuns = opts.maxRuns ?? 200;
  }

  /** Record one run. Further calls after a decision are ignored. */
  observe(passed: boolean): SprtState {
    if (this.decided) return this.state();
    this.runs++;
    if (passed) this.passes++;
    this.llr += passed ? this.passStep : this.failStep;
    if (this.llr >= this.upper) this.decided = "pass";
    else if (this.llr <= this.lower) this.decided = "fail";
    else if (this.runs >= this.maxRuns) this.decided = "inconclusive";
    return this.state();
  }

  state(): SprtState {
    return { verdict: this.decided ?? "continue", runs: this.runs, passes: this.passes, llr: this.llr, upper: this.upper, lower: this.lower };
  }
}

/**
 * Drive an SPRT with an async trial (e.g. "call the model once and run the
 * assertions"). Returns as soon as the test decides.
 */
export async function runSequential(trial: (i: number) => Promise<boolean>, opts: SprtOptions): Promise<SprtState> {
  const t = new SequentialPassRateTest(opts);
  let s = t.state();
  for (let i = 0; s.verdict === "continue"; i++) s = t.observe(await trial(i));
  return s;
}
