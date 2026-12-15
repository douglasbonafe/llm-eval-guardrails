import { readFileSync } from "node:fs";
import { z } from "zod";
import {

  bootstrapInterval,
  cohenKappa,
  confusionMatrix,
  describeKappa,
  exactAgreement,
  seededRandom,
  spearman,
  type Interval,
} from "./stats";

/**
 * One item scored by humans and by the judge.
 * - `human`: the human score on the judge's scale (a mean of several raters is fine).
 * - `judge`: one judge score, or several samples of the same judge on the same item.
 *   `null` marks a reply the judge produced but that could not be parsed.
 * - `group`: items that share a source (same article, same conversation). Splits and
 *   bootstrap resampling keep a group together so it cannot leak across them.
 * - `length`: optional size of the graded output (words), used for the length-bias probe.
 */
export const LabeledVerdict = z.object({
  id: z.string().min(1),
  group: z.string().min(1).optional(),
  human: z.number(),
  judge: z.union([z.number(), z.array(z.number().nullable()).min(1)]),
  length: z.number().nonnegative().optional(),
});
export type LabeledVerdictT = z.infer<typeof LabeledVerdict>;

export function loadLabeledVerdicts(path: string): LabeledVerdictT[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const out: LabeledVerdictT[] = [];
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch (e) {
      throw new Error(`${path}:${i + 1}: invalid JSON (${(e as Error).message})`);
    }
    const parsed = LabeledVerdict.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`${path}:${i + 1}: ${parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`);
    }
    if (seen.has(parsed.data.id)) throw new Error(`${path}:${i + 1}: duplicate id "${parsed.data.id}"`);
    seen.add(parsed.data.id);
    out.push(parsed.data);
  });
  if (out.length === 0) throw new Error(`${path}: no labeled verdicts`);
  return out;
}

/** How to turn the judge samples of one item into one score. */
export type Aggregation = { kind: "first" } | { kind: "mean"; samples: number };

/** Returns null when none of the samples used could be parsed. */
export function aggregateJudge(judge: number | (number | null)[], agg: Aggregation): number | null {
  const samples = typeof judge === "number" ? [judge] : judge;
  if (agg.kind === "first") return samples[0] ?? null;
  const used = samples.slice(0, agg.samples).filter((v): v is number => v !== null);
  if (used.length === 0) return null;
  return used.reduce((s, v) => s + v, 0) / used.length;
}

export interface BinaryMetrics {
  n: number;
  truePass: number;
  falsePass: number;
  falseFail: number;
  trueFail: number;
  accuracy: number;
  kappa: number;
  /** Share of outputs humans failed that the judge passed. The dangerous error. */
  falsePassRate: number;
  /** Share of outputs humans passed that the judge failed. The expensive error. */
  falseFailRate: number;
}

export function binaryMetrics(judgePass: readonly boolean[], humanPass: readonly boolean[]): BinaryMetrics {
  const m = confusionMatrix(judgePass, humanPass, [true, false]);
  const [[tp, fp], [fn, tn]] = m;
  const n = tp + fp + fn + tn;
  return {
    n,
    truePass: tp,
    falsePass: fp,
    falseFail: fn,
    trueFail: tn,
    accuracy: n ? (tp + tn) / n : NaN,
    kappa: cohenKappa(judgePass, humanPass, [true, false]),
    falsePassRate: fp + tn ? fp / (fp + tn) : NaN,
    falseFailRate: tp + fn ? fn / (tp + fn) : NaN,
  };
}

/**
 * Which judge threshold to pick on the calibration split.
 * - `max-kappa`: the threshold with the best chance-corrected agreement.
 * - `max-false-pass`: the lowest false-fail rate among thresholds whose false-pass
 *   rate stays at or under `limit` (use this when shipping a bad answer costs more
 *   than blocking a good one).
 */
export type Objective = { kind: "max-kappa" } | { kind: "max-false-pass"; limit: number };

export interface ThresholdRow {
  threshold: number;
  metrics: BinaryMetrics;
}

/** Judge passes an item when its score is >= threshold. A parse failure never passes. */
export function sweepThresholds(scores: readonly (number | null)[], humanPass: readonly boolean[]): ThresholdRow[] {
  const candidates = [...new Set(scores.filter((s): s is number => s !== null))].sort((a, b) => a - b);
  return candidates.map((t) => ({
    threshold: t,
    metrics: binaryMetrics(
      scores.map((s) => s !== null && s >= t),
      humanPass,
    ),
  }));
}

export function chooseThreshold(rows: readonly ThresholdRow[], objective: Objective): ThresholdRow | undefined {
  const byKappa = (a: ThresholdRow, b: ThresholdRow) =>
    (Number.isNaN(b.metrics.kappa) ? -Infinity : b.metrics.kappa) - (Number.isNaN(a.metrics.kappa) ? -Infinity : a.metrics.kappa);
  if (objective.kind === "max-kappa") return [...rows].sort(byKappa)[0];
  const ok = rows.filter((r) => r.metrics.falsePassRate <= objective.limit);
  return ok.sort((a, b) => a.metrics.falseFailRate - b.metrics.falseFailRate || byKappa(a, b))[0];
}

/** Deterministic split by group: the same seed always gives the same halves. */
export function splitByGroup<T extends { id: string; group?: string }>(
  items: readonly T[],
  calibrationShare: number,
  seed: number,
): { calibration: T[]; holdout: T[] } {
  const groups = [...new Set(items.map((x) => x.group ?? x.id))].sort();
  const rand = seededRandom(seed);
  for (let i = groups.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [groups[i], groups[j]] = [groups[j], groups[i]];
  }
  const cut = Math.round(groups.length * calibrationShare);
  const calib = new Set(groups.slice(0, cut));
  return {
    calibration: items.filter((x) => calib.has(x.group ?? x.id)),
    holdout: items.filter((x) => !calib.has(x.group ?? x.id)),
  };
}

export interface CalibrationOptions {
  /** Human score at or above which an output counts as acceptable. */
  humanPassAt: number;
  /** Ordered scale of the judge, e.g. [1,2,3,4,5]. Human scores are rounded onto it for kappa. */
  scale: number[];
  aggregation?: Aggregation;
  objective?: Objective;
  /** Share of groups used to choose the threshold; the rest is the holdout. Default 0.5. */
  calibrationShare?: number;
  seed?: number;
  bootstrapIterations?: number;
  /** How many worst misses to list. Default 5. */
  misses?: number;
}

export interface CalibrationReport {
  items: number;
  parseFailures: number;
  aggregation: Aggregation;
  humanPassAt: number;
  humanPassRate: number;
  /** Agreement on the full ordinal scale (single scores rounded onto `scale`). */
  ordinal: {
    n: number;
    exactAgreement: number;
    kappa: number;
    quadraticKappa: number;
    spearman: number;
    spearmanInterval: Interval;
    meanHuman: number;
    meanJudge: number;
    confusion: number[][];
  };
  /** The judge against itself: first sample vs second sample of the same item. */
  selfAgreement?: { n: number; exactAgreement: number; kappa: number; quadraticKappa: number };
  /** Spearman between output length and (judge - human). Positive: longer outputs get extra credit. */
  lengthBias?: { n: number; spearman: number; interval: Interval };
  threshold: {
    objective: Objective;
    naive: { threshold: number; holdout: BinaryMetrics };
    chosen: number | null;
    calibration: BinaryMetrics | null;
    holdout: BinaryMetrics | null;
    holdoutKappaInterval: Interval | null;
    sweep: ThresholdRow[];
  };
  /** Outputs the judge passed that humans scored lowest. Read these first. */
  worstMisses: { id: string; human: number; judge: number }[];
  verdict: string;
}

const round = (v: number, scale: number[]): number => {
  const r = Math.round(v);
  return Math.min(scale[scale.length - 1], Math.max(scale[0], r));
};

export function calibrateJudge(items: readonly LabeledVerdictT[], opts: CalibrationOptions): CalibrationReport {
  const aggregation = opts.aggregation ?? { kind: "first" };
  const objective = opts.objective ?? { kind: "max-kappa" };
  const seed = opts.seed ?? 7;
  const iterations = opts.bootstrapIterations ?? 1000;
  const scale = opts.scale;

  const scored = items.map((x) => ({ ...x, score: aggregateJudge(x.judge, aggregation), pass: x.human >= opts.humanPassAt }));
  const parseFailures = scored.filter((x) => x.score === null).length;
  const valid = scored.filter((x): x is typeof x & { score: number } => x.score !== null);

  // Ordinal agreement. Kappa needs categories, so only defined for single-score aggregation.
  const humanCat = valid.map((x) => round(x.human, scale));
  const judgeCat = valid.map((x) => round(x.score, scale));
  const humans = valid.map((x) => x.human);
  const judges = valid.map((x) => x.score);
  const ordinal = {
    n: valid.length,
    exactAgreement: exactAgreement(judgeCat, humanCat),
    kappa: cohenKappa(judgeCat, humanCat, scale),
    quadraticKappa: cohenKappa(judgeCat, humanCat, scale, "quadratic"),
    spearman: spearman(judges, humans),
    spearmanInterval: bootstrapInterval(
      valid.length,
      (ix) => spearman(ix.map((i) => judges[i]), ix.map((i) => humans[i])),
      { iterations, seed, clusters: valid.map((x) => x.group ?? x.id) },
    ),
    meanHuman: humans.reduce((s, v) => s + v, 0) / (humans.length || 1),
    meanJudge: judges.reduce((s, v) => s + v, 0) / (judges.length || 1),
    confusion: confusionMatrix(judgeCat, humanCat, scale),
  };

  // Self-agreement: does the judge agree with itself on a second sample?
  let selfAgreement: CalibrationReport["selfAgreement"];
  const pairs = items
    .map((x) => (Array.isArray(x.judge) && x.judge.length > 1 ? [x.judge[0], x.judge[1]] : null))
    .filter((p): p is [number, number] => p !== null && p[0] !== null && p[1] !== null);
  if (pairs.length > 0) {
    const a = pairs.map((p) => round(p[0], scale));
    const b = pairs.map((p) => round(p[1], scale));
    selfAgreement = {
      n: pairs.length,
      exactAgreement: exactAgreement(a, b),
      kappa: cohenKappa(a, b, scale),
      quadraticKappa: cohenKappa(a, b, scale, "quadratic"),
    };
  }

  // Length bias: does the judge's error grow with output length?
  let lengthBias: CalibrationReport["lengthBias"];
  const withLen = valid.filter((x) => x.length !== undefined);
  if (withLen.length >= 10) {
    const len = withLen.map((x) => x.length!);
    const resid = withLen.map((x) => x.score - x.human);
    lengthBias = {
      n: withLen.length,
      spearman: spearman(len, resid),
      interval: bootstrapInterval(
        withLen.length,
        (ix) => spearman(ix.map((i) => len[i]), ix.map((i) => resid[i])),
        { iterations, seed, clusters: withLen.map((x) => x.group ?? x.id) },
      ),
    };
  }

  // Threshold: choose on the calibration split, report on the holdout it never saw.
  const { calibration, holdout } = splitByGroup(scored, opts.calibrationShare ?? 0.5, seed);
  const sweep = sweepThresholds(calibration.map((x) => x.score), calibration.map((x) => x.pass));
  const pick = chooseThreshold(sweep, objective);
  const holdoutMetrics = (t: number) =>
    binaryMetrics(holdout.map((x) => x.score !== null && x.score >= t), holdout.map((x) => x.pass));
  let holdoutKappaInterval: Interval | null = null;
  if (pick) {
    const jp = holdout.map((x) => x.score !== null && x.score >= pick.threshold);
    const hp = holdout.map((x) => x.pass);
    holdoutKappaInterval = bootstrapInterval(
      holdout.length,
      (ix) => cohenKappa(ix.map((i) => jp[i]), ix.map((i) => hp[i]), [true, false]),
      { iterations, seed, clusters: holdout.map((x) => x.group ?? x.id) },
    );
  }
  const naiveT = opts.humanPassAt;
  const threshold = {
    objective,
    naive: { threshold: naiveT, holdout: holdoutMetrics(naiveT) },
    chosen: pick ? pick.threshold : null,
    calibration: pick ? pick.metrics : null,
    holdout: pick ? holdoutMetrics(pick.threshold) : null,
    holdoutKappaInterval,
    sweep,
  };

  const cutoff = pick ? pick.threshold : naiveT;
  const worstMisses = valid
    .filter((x) => x.score >= cutoff && !x.pass)
    .sort((a, b) => a.human - b.human || b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, opts.misses ?? 5)
    .map((x) => ({ id: x.id, human: x.human, judge: x.score }));

  const k = threshold.holdout?.kappa ?? NaN;
  const verdict = `holdout kappa ${Number.isNaN(k) ? "n/a" : k.toFixed(2)} (${describeKappa(k)})`;

  return {
    items: items.length,
    parseFailures,
    aggregation,
    humanPassAt: opts.humanPassAt,
    humanPassRate: scored.filter((x) => x.pass).length / (scored.length || 1),
    ordinal,
    selfAgreement,
    lengthBias,
    threshold,
    worstMisses,
    verdict,
  };
}

