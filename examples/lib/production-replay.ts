/**
 * A day of simulated production traffic for Trailhead Assist, built from the
 * repo's own cases and hand-written answer sets.
 *
 * Each request picks a case at random (seeded) and serves the answer from
 * datasets/responses/good.json. At `changeAtHour` a deploy (prompt v14) changes
 * only the RAG segment: from then on, RAG requests get the answers from
 * degraded.json, where 2 of the 6 RAG answers are broken (the Standard shipping
 * time quoted for Expedited, and an invented warehouse manager). Every other
 * segment keeps serving good answers. The online monitor has to notice that from
 * a 5% sample, scored with the cases' real assertions.
 *
 * Stand-in to be honest about: production traffic has no per-case expected
 * answers. Here the cases' assertions play the role of reference-free scorers
 * (format checks, policy checks, a judge). The detector and sampler code is the
 * same either way.
 */
import { resolve } from "node:path";
import {
  BernoulliCusum,
  LocalEmbeddingProvider,
  OnlineMonitor,
  RecordedJudge,
  Sampler,
  loadDataset,
  loadResponseSet,
  mulberry32,
  type AssertionContext,
  type EvalCase,
  type LlmSpan,
  type QualityAlert,
  type Scorer,
} from "../../src";

export interface ReplayOptions {
  hours?: number;
  changeAtHour?: number;
  trafficPerHour?: number;
  sampleRate?: number;
  seed?: number;
  /** Share of requests that time out (always sampled, kept out of the rate). */
  errorRate?: number;
  root?: string;
}

export interface ReplayResult {
  alerts: Array<QualityAlert & { minutesAfterChange: number; requestsAfterChange: number }>;
  counters: OnlineMonitor["counters"];
  requests: number;
  changeAtMs: number;
  /** Failing answers actually served in the RAG segment after the change. */
  badAnswersServedAfterChange: number;
  firstSpan: LlmSpan;
}

const HOUR = 3_600_000;

/** Thresholds from benchmarks/online-monitoring.json (5% of 1,000 answers/hour, ~1 false alarm per 30 days). */
export const CALIBRATED = { p0: 0.04, p1: 0.08, hGlobal: 8.367, hSegment: 5.989 };

export async function runProductionReplay(opts: ReplayOptions = {}): Promise<ReplayResult> {
  const hours = opts.hours ?? 24;
  const changeAtHour = opts.changeAtHour ?? 12;
  const perHour = opts.trafficPerHour ?? 1000;
  const root = opts.root ?? resolve(__dirname, "../..");
  const rand = mulberry32(opts.seed ?? 7);

  const cases = loadDataset(resolve(root, "datasets"));
  const good = loadResponseSet(resolve(root, "datasets/responses/good.json"));
  const bad = loadResponseSet(resolve(root, "datasets/responses/degraded.json"));
  const byId = new Map(cases.map((c) => [c.id, c]));
  const segmentOf = (c: EvalCase) => c.tags?.[0] ?? "other";
  const judges = { v13: new RecordedJudge(good.judge ?? {}), v14: new RecordedJudge(bad.judge ?? {}) };
  const embeddings = new LocalEmbeddingProvider();

  // trace id -> case id: in production this is the span's own content; here we look it up.
  const caseOfTrace = new Map<string, string>();

  const caseAssertions: Scorer = async (span) => {
    const c = byId.get(caseOfTrace.get(span.traceId)!)!;
    const ctx: AssertionContext = {
      output: span.output ?? "",
      context: c.context,
      embeddings,
      caseId: c.id,
      input: c.input,
      judge: span.promptVersion === "v14" ? judges.v14 : judges.v13,
    };
    const results = await Promise.all(c.assertions.map((a) => a.evaluate(ctx)));
    const failedOne = results.find((r) => !r.passed);
    return {
      name: "trailhead.case-assertions",
      passed: !failedOne,
      score: results.reduce((s, r) => s + r.score, 0) / results.length,
      explanation: failedOne ? `${failedOne.type}: ${failedOne.message}` : undefined,
    };
  };

  const monitor = new OnlineMonitor({
    sampler: new Sampler({ baseRate: opts.sampleRate ?? 0.05, maxPerWindow: 400 }),
    scorers: [caseAssertions],
    makeDetector: (scope) =>
      new BernoulliCusum(CALIBRATED.p0, CALIBRATED.p1, scope === "global" ? CALIBRATED.hGlobal : CALIBRATED.hSegment),
    now: () => clock,
  });

  const t0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  const changeAtMs = t0 + changeAtHour * HOUR;
  let clock = t0;
  let badServed = 0;
  let firstSpan: LlmSpan | undefined;
  const alerts: ReplayResult["alerts"] = [];
  const total = hours * perHour;

  for (let i = 0; i < total; i++) {
    clock = t0 + Math.floor((i * HOUR) / perHour);
    const c = cases[Math.floor(rand() * cases.length)];
    const segment = segmentOf(c);
    const afterChange = clock >= changeAtMs;
    const deployed = afterChange && segment === "rag";
    const output = (deployed ? bad : good).outputs[c.id];
    if (deployed && bad.expectFail?.includes(c.id)) badServed++;

    // Random trace ids, as a real tracer makes them; the sampler hashes them.
    const traceId = Math.floor(rand() * 2 ** 32).toString(16).padStart(8, "0") + i.toString(16).padStart(8, "0");
    caseOfTrace.set(traceId, c.id);
    const span: LlmSpan = {
      traceId,
      spanId: `s${i.toString(16)}`,
      startTimeMs: clock,
      durationMs: 400 + Math.floor(rand() * 900),
      operation: "chat",
      provider: "anthropic",
      requestModel: "claude-haiku-4-5",
      segment,
      promptVersion: deployed ? "v14" : "v13",
      input: c.input[c.input.length - 1].content,
      output,
      errorType: rand() < (opts.errorRate ?? 0.002) ? "timeout" : undefined,
    };
    firstSpan ??= span;
    const res = await monitor.observe(span);
    for (const a of res.alerts) {
      const requestsAfterChange = afterChange ? i - changeAtHour * perHour + 1 : 0;
      alerts.push({ ...a, minutesAfterChange: Math.round((clock - changeAtMs) / 60_000), requestsAfterChange });
    }
  }

  return {
    alerts,
    counters: monitor.counters,
    requests: total,
    changeAtMs,
    badAnswersServedAfterChange: badServed,
    firstSpan: firstSpan!,
  };
}
