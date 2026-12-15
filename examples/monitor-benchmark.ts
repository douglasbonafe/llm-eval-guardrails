/**
 * How fast does each alert catch a quality drop, and how often does it cry wolf?
 *
 * Monte Carlo over simulated pass/fail streams of evaluated production answers.
 * Every number it prints is measured by this script from a fixed seed, so a rerun
 * gives the same output. The inputs (traffic, failure rates, segment sizes) are
 * assumptions written in CONFIG below: change them to your own and rerun.
 *
 * What it does NOT measure: whether your scorers are right. A judge that misses
 * half the bad answers halves the visible drift; calibrate it first.
 *
 *   npm run bench:monitor            (writes benchmarks/online-monitoring.{json,md})
 *   npm run bench:monitor -- --quick (fewer runs, for a smoke check)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  BernoulliCusum,
  WindowRateDetector,
  calibrateCusumThreshold,
  calibrateWindowThreshold,
  mulberry32,
  type Detector,
} from "../src";

const quick = process.argv.includes("--quick");

const CONFIG = {
  seed: 20261215,
  /** Answers served per hour. */
  trafficPerHour: 1000,
  /** Fraction of answers sent to the online evaluator. */
  sampleRate: 0.05,
  /** Failure rate you live with today (what the evaluator flags on a normal day). */
  p0: 0.04,
  /** CUSUM is designed to catch a doubling. It is never told the real drift. */
  p1Design: 0.08,
  /** False-alarm budget: about one false page per this many days, per monitor. */
  falseAlarmEveryDays: 30,
  /** Segment scenario: traffic split in this many equal segments, one breaks. */
  segments: 10,
  segmentBrokenFailRate: 0.3,
  /** Global scenario: every answer gets a bit worse. */
  globalDriftFailRate: 0.08,
  /** Rolling-window detector size, in evaluations (about 10 hours at 5%). */
  rollingWindow: 500,
  runs: quick ? 120 : 1000,
  calibrationRuns: quick ? 60 : 200,
  /** Give up and count as missed after this many days. */
  maxDelayDays: 14,
  sampleRateSweep: [0.01, 0.02, 0.05, 0.1, 0.2],
};

interface Scope {
  detector: Detector;
  /** Segment index this scope watches, or -1 for all traffic. */
  segment: number;
}

interface StreamSpec {
  evalsPerHour: number;
  /** Failure rate for an evaluation from segment s, after the change. */
  afterRate: (segment: number) => number;
  segments: number;
}

/** Feeds one evaluation to every scope that watches it. Returns true on any alarm. */
function step(scopes: Scope[], segment: number, failed: boolean): boolean {
  let alarm = false;
  for (const sc of scopes) {
    if (sc.segment !== -1 && sc.segment !== segment) continue;
    if (sc.detector.update(failed).alarm) {
      alarm = true;
      sc.detector.reset();
    }
  }
  return alarm;
}

/**
 * Detection delay in evaluations: one day of normal traffic first (alarms there
 * are reset and ignored, so the detector starts from a realistic state), then
 * the change, then count evaluations until the first alarm in any scope.
 */
function measureDelays(makeScopes: () => Scope[], spec: StreamSpec, seed: number): number[] {
  const rand = mulberry32(seed);
  const warmup = spec.evalsPerHour * 24;
  const cap = spec.evalsPerHour * 24 * CONFIG.maxDelayDays;
  const delays: number[] = [];
  for (let r = 0; r < CONFIG.runs; r++) {
    const scopes = makeScopes();
    for (let i = 0; i < warmup; i++) {
      const seg = Math.floor(rand() * spec.segments);
      step(scopes, seg, rand() < CONFIG.p0);
    }
    let delay = Infinity;
    for (let i = 1; i <= cap; i++) {
      const seg = Math.floor(rand() * spec.segments);
      if (step(scopes, seg, rand() < spec.afterRate(seg))) {
        delay = i;
        break;
      }
    }
    delays.push(delay);
  }
  return delays;
}

/** False alarms per 30 days on normal traffic only, averaged over runs. */
function measureFalseAlarms(makeScopes: () => Scope[], evalsPerHour: number, segments: number, seed: number): number {
  const rand = mulberry32(seed);
  const n = evalsPerHour * 24 * 30;
  const runs = Math.max(50, Math.floor(CONFIG.runs / 4));
  let alarms = 0;
  for (let r = 0; r < runs; r++) {
    const scopes = makeScopes();
    for (let i = 0; i < n; i++) {
      if (step(scopes, Math.floor(rand() * segments), rand() < CONFIG.p0)) alarms++;
    }
  }
  return alarms / runs;
}

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
}

interface Row {
  scenario: string;
  monitor: string;
  sampleRate: number;
  evalsPerDay: number;
  falseAlarmsPer30Days: number;
  medianDelayHours: number | null;
  p90DelayHours: number | null;
  missedPct: number;
  /** Extra failing answers served to customers between the change and the median alert. */
  extraBadAnswersAtMedian: number | null;
}

function summarize(
  scenario: string,
  monitor: string,
  sampleRate: number,
  evalsPerHour: number,
  delays: number[],
  falseAlarms: number,
  excessFailRate: number,
): Row {
  const hit = delays.filter((d) => Number.isFinite(d));
  const toHours = (evals: number) => evals / evalsPerHour;
  const med = hit.length * 2 > delays.length ? toHours(quantile(delays, 0.5)) : null;
  const p90 = hit.length >= delays.length * 0.9 ? toHours(quantile(delays, 0.9)) : null;
  return {
    scenario,
    monitor,
    sampleRate,
    evalsPerDay: evalsPerHour * 24,
    falseAlarmsPer30Days: round(falseAlarms, 2),
    medianDelayHours: med === null ? null : round(med, 1),
    p90DelayHours: p90 === null ? null : round(p90, 1),
    missedPct: round((100 * (delays.length - hit.length)) / delays.length, 1),
    extraBadAnswersAtMedian: med === null ? null : Math.round(med * CONFIG.trafficPerHour * excessFailRate),
  };
}

function round(x: number, d: number): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

function main() {
  const t0 = Date.now();
  const { p0, p1Design } = CONFIG;
  const evalsPerHour = CONFIG.trafficPerHour * CONFIG.sampleRate;
  const arl0 = evalsPerHour * 24 * CONFIG.falseAlarmEveryDays;
  const rows: Row[] = [];
  const calib: Record<string, number> = {};
  let seed = CONFIG.seed;
  const nextSeed = () => ++seed;

  // ---------- Scenario A: every answer gets worse (4% -> 8%) ----------
  const hCusum = calibrateCusumThreshold(p0, p1Design, arl0, { runs: CONFIG.calibrationRuns, seed: nextSeed() });
  const kWindow = calibrateWindowThreshold(CONFIG.rollingWindow, p0, arl0, { runs: CONFIG.calibrationRuns, seed: nextSeed() });
  // The alert people write first: "page if this hour's failure rate is over 2x normal".
  const kHourly = Math.floor(2 * p0 * evalsPerHour);
  // The same hourly check with its threshold raised until it meets the false-alarm budget.
  const kHourlyCal = calibrateWindowThreshold(evalsPerHour, p0, arl0, {
    runs: CONFIG.calibrationRuns,
    seed: nextSeed(),
    step: evalsPerHour,
  });
  calib.hourlyCalibratedMaxFailures = kHourlyCal;
  calib.cusumH = round(hCusum, 3);
  calib.rollingWindowMaxFailures = kWindow;
  calib.hourlyMaxFailures = kHourly;

  const globalSpec: StreamSpec = { evalsPerHour, segments: 1, afterRate: () => CONFIG.globalDriftFailRate };
  const excessA = CONFIG.globalDriftFailRate - p0;
  const monitorsA: Array<[string, () => Scope[]]> = [
    [`Hourly rate > ${2 * p0 * 100}% (uncalibrated)`, () => [{ detector: new WindowRateDetector(evalsPerHour, kHourly, evalsPerHour), segment: -1 }]],
    [`Hourly rate, calibrated (> ${kHourlyCal} of ${evalsPerHour})`, () => [{ detector: new WindowRateDetector(evalsPerHour, kHourlyCal, evalsPerHour), segment: -1 }]],
    [`Rolling ${CONFIG.rollingWindow} evals, calibrated`, () => [{ detector: new WindowRateDetector(CONFIG.rollingWindow, kWindow), segment: -1 }]],
    ["Bernoulli CUSUM, calibrated", () => [{ detector: new BernoulliCusum(p0, p1Design, hCusum), segment: -1 }]],
  ];
  for (const [name, make] of monitorsA) {
    const delays = measureDelays(make, globalSpec, nextSeed());
    const fa = measureFalseAlarms(make, evalsPerHour, 1, nextSeed());
    rows.push(summarize("A: all answers 4% -> 8%", name, CONFIG.sampleRate, evalsPerHour, delays, fa, excessA));
  }

  // ---------- Scenario B: one segment of ten breaks (4% -> 30%) ----------
  const S = CONFIG.segments;
  const segAfter = (s: number) => (s === 0 ? CONFIG.segmentBrokenFailRate : p0);
  const segSpec: StreamSpec = { evalsPerHour, segments: S, afterRate: segAfter };
  const excessB = (CONFIG.segmentBrokenFailRate - p0) / S;
  // Same false-alarm budget for the whole monitor: S + 1 detectors share it.
  const scopes = S + 1;
  const hGlobalShared = calibrateCusumThreshold(p0, p1Design, arl0 * scopes, { runs: CONFIG.calibrationRuns, seed: nextSeed() });
  const hSegment = calibrateCusumThreshold(p0, p1Design, (arl0 / S) * scopes, { runs: CONFIG.calibrationRuns, seed: nextSeed() });
  calib.cusumHGlobalInSegmentedMonitor = round(hGlobalShared, 3);
  calib.cusumHPerSegment = round(hSegment, 3);

  const monitorsB: Array<[string, () => Scope[]]> = [
    ["Global CUSUM only", () => [{ detector: new BernoulliCusum(p0, p1Design, hCusum), segment: -1 }]],
    [
      `Global + ${S} per-segment CUSUMs`,
      () => [
        { detector: new BernoulliCusum(p0, p1Design, hGlobalShared), segment: -1 },
        ...Array.from({ length: S }, (_, s) => ({ detector: new BernoulliCusum(p0, p1Design, hSegment), segment: s })),
      ],
    ],
  ];
  for (const [name, make] of monitorsB) {
    const delays = measureDelays(make, segSpec, nextSeed());
    const fa = measureFalseAlarms(make, evalsPerHour, S, nextSeed());
    rows.push(summarize(`B: 1 of ${S} segments 4% -> 30%`, name, CONFIG.sampleRate, evalsPerHour, delays, fa, excessB));
  }

  // ---------- Scenario C: how much sampling is enough (CUSUM, scenario A) ----------
  for (const rate of CONFIG.sampleRateSweep) {
    const eph = CONFIG.trafficPerHour * rate;
    const h = calibrateCusumThreshold(p0, p1Design, eph * 24 * CONFIG.falseAlarmEveryDays, { runs: CONFIG.calibrationRuns, seed: nextSeed() });
    calib[`cusumH@${rate}`] = round(h, 3);
    const make = () => [{ detector: new BernoulliCusum(p0, p1Design, h), segment: -1 }];
    const delays = measureDelays(make, { evalsPerHour: eph, segments: 1, afterRate: () => CONFIG.globalDriftFailRate }, nextSeed());
    const fa = measureFalseAlarms(make, eph, 1, nextSeed());
    rows.push(summarize("C: sample-rate sweep, all answers 4% -> 8%", "Bernoulli CUSUM, calibrated", rate, eph, delays, fa, excessA));
  }

  const result = {
    generatedBy: "examples/monitor-benchmark.ts",
    note: "Simulated pass/fail streams with a fixed seed. Inputs are the assumptions in config; outputs are measured.",
    quick,
    config: CONFIG,
    calibration: calib,
    rows,
    runtimeSeconds: round((Date.now() - t0) / 1000, 1),
  };

  const md = renderMarkdown(result.rows, calib);
  console.log(md);
  if (!quick) {
    mkdirSync("benchmarks", { recursive: true });
    writeFileSync("benchmarks/online-monitoring.json", JSON.stringify(result, null, 2) + "\n");
    writeFileSync("benchmarks/online-monitoring.md", md);
    console.log("wrote benchmarks/online-monitoring.json and benchmarks/online-monitoring.md");
  }
  console.log(`runtime ${result.runtimeSeconds}s`);
}

function renderMarkdown(rows: Row[], calib: Record<string, number>): string {
  const fmt = (x: number | null) => (x === null ? "n/a" : String(x));
  const lines = [
    "# Online monitoring benchmark",
    "",
    `Traffic ${CONFIG.trafficPerHour} answers/hour, normal failure rate ${CONFIG.p0 * 100}%, false-alarm budget about 1 per ${CONFIG.falseAlarmEveryDays} days per monitor, ${CONFIG.runs} runs per row, seed ${CONFIG.seed}. Delays are from the moment quality changes. "Extra bad answers" = answers served between the change and the median alert, times the excess failure rate.`,
    "",
    "| Scenario | Monitor | Sample | Evals/day | False alarms / 30 d | Median delay (h) | p90 delay (h) | Missed in 14 d | Extra bad answers (median) |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.scenario} | ${r.monitor} | ${r.sampleRate * 100}% | ${r.evalsPerDay} | ${r.falseAlarmsPer30Days} | ${fmt(r.medianDelayHours)} | ${fmt(r.p90DelayHours)} | ${r.missedPct}% | ${fmt(r.extraBadAnswersAtMedian)} |`,
    ),
    "",
    `Calibrated thresholds: ${Object.entries(calib)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`,
    "",
  ];
  return lines.join("\n");
}

main();
