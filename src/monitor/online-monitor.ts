import type { Detector } from "./detector";
import { Sampler, type SampleReason } from "./sampler";
import { evaluationEvent, type EvaluationEvent, type EvaluationResult, type LlmSpan } from "./span";

/**
 * Scores one production answer. In production you have no expected answer, so
 * scorers are reference-free: format checks, policy checks (no leaked codes, no
 * echoed PII), groundedness against the retrieved context, an LLM judge rubric.
 */
export type Scorer = (span: LlmSpan) => Promise<EvaluationResult> | EvaluationResult;

export interface QualityAlert {
  /** "segment:<name>" or "global". */
  scope: string;
  detector: string;
  firedAtMs: number;
  /** Evaluations the detector had seen since its last reset. */
  evaluations: number;
  statistic: number;
  /**
   * Evaluations since the detector statistic last sat at zero. For CUSUM that is
   * the standard estimate of when the change started, so this is the failure rate
   * of the bad period, not diluted by the good hours before it.
   */
  sinceChange: { evaluations: number; failRate: number; estimatedStartMs: number };
  /** Failure rate over the most recent evaluations in this scope (may include good hours). */
  recentFailRate: number;
  recentWindow: number;
  /** Prompt versions seen in the recent failures: the first suspect after a deploy. */
  promptVersions: string[];
  /** Up to 5 failing trace ids, so whoever is on call opens real examples first. */
  exampleTraceIds: string[];
}

export interface OnlineMonitorOptions {
  sampler: Sampler;
  scorers: Scorer[];
  /** A fresh detector per scope. Called once for "global" and once per segment seen. */
  makeDetector: (scope: string) => Detector;
  /** Also run a detector per segment, not only global. Default true. */
  perSegment?: boolean;
  /** Recent evaluations kept per scope for the alert payload. Default 200. */
  recentWindow?: number;
  /** Called on every alarm. Wire this to the pager, Slack, an incident tool. */
  onAlert?: (alert: QualityAlert) => void;
  now?: () => number;
}

interface Evaluated {
  failed: boolean;
  traceId: string;
  promptVersion: string;
  timeMs: number;
}

interface ScopeState {
  detector: Detector;
  recent: Evaluated[];
  /** Evaluations since the statistic was last zero (capped, oldest dropped). */
  run: Evaluated[];
}

export interface ObserveResult {
  sampled: boolean;
  reason: SampleReason;
  events: EvaluationEvent[];
  failed?: boolean;
  alerts: QualityAlert[];
}

/**
 * The online-evaluation loop: sample a span, score it, emit OpenTelemetry
 * evaluation events, feed the verdict to a drift detector per scope, alert.
 *
 * Only base-rate samples feed the detectors. Forced samples (errors, thumbs-down,
 * guardrail hits) are scored and emitted but kept out of the rate estimate,
 * because they are chosen for being bad and would make every hour look broken.
 */
export class OnlineMonitor {
  private readonly scopes = new Map<string, ScopeState>();
  private readonly perSegment: boolean;
  private readonly recentWindow: number;
  private readonly now: () => number;
  readonly alerts: QualityAlert[] = [];
  readonly counters = { seen: 0, sampled: 0, forced: 0, scored: 0, failed: 0 };

  constructor(private readonly opts: OnlineMonitorOptions) {
    this.perSegment = opts.perSegment ?? true;
    this.recentWindow = opts.recentWindow ?? 200;
    this.now = opts.now ?? Date.now;
  }

  async observe(span: LlmSpan): Promise<ObserveResult> {
    this.counters.seen++;
    const decision = this.opts.sampler.decide(span);
    if (!decision.sampled) return { sampled: false, reason: decision.reason, events: [], alerts: [] };
    this.counters.sampled++;

    const results: EvaluationResult[] = [];
    for (const scorer of this.opts.scorers) results.push(await scorer(span));
    this.counters.scored++;
    const t = this.now();
    const events = results.map((r) => evaluationEvent(span, r, t));
    const failed = results.some((r) => !r.passed);
    if (failed) this.counters.failed++;

    if (decision.reason !== "base-rate") {
      this.counters.forced++;
      return { sampled: true, reason: decision.reason, events, failed, alerts: [] };
    }

    const alerts: QualityAlert[] = [];
    const scopes = this.perSegment ? ["global", `segment:${span.segment}`] : ["global"];
    for (const scope of scopes) {
      const alert = this.feed(scope, failed, span, t);
      if (alert) alerts.push(alert);
    }
    return { sampled: true, reason: decision.reason, events, failed, alerts };
  }

  private feed(scope: string, failed: boolean, span: LlmSpan, t: number): QualityAlert | undefined {
    let st = this.scopes.get(scope);
    if (!st) {
      st = { detector: this.opts.makeDetector(scope), recent: [], run: [] };
      this.scopes.set(scope, st);
    }
    const item: Evaluated = { failed, traceId: span.traceId, promptVersion: span.promptVersion, timeMs: span.startTimeMs };
    st.recent.push(item);
    if (st.recent.length > this.recentWindow) st.recent.shift();

    const state = st.detector.update(failed);
    if (state.statistic === 0) st.run = [];
    else {
      st.run.push(item);
      if (st.run.length > 10_000) st.run.shift();
    }
    if (!state.alarm) return undefined;

    const failures = st.run.filter((r) => r.failed);
    const recentFailures = st.recent.filter((r) => r.failed);
    const alert: QualityAlert = {
      scope,
      detector: st.detector.name,
      firedAtMs: t,
      evaluations: state.n,
      statistic: state.statistic,
      sinceChange: {
        evaluations: st.run.length,
        failRate: st.run.length === 0 ? 0 : failures.length / st.run.length,
        estimatedStartMs: st.run[0]?.timeMs ?? t,
      },
      recentFailRate: recentFailures.length / st.recent.length,
      recentWindow: st.recent.length,
      promptVersions: [...new Set(failures.map((f) => f.promptVersion))],
      exampleTraceIds: failures.slice(-5).map((f) => f.traceId),
    };
    st.run = [];
    // Reset after an alarm so one incident does not page on every later evaluation.
    // If nothing is fixed, the statistic climbs again and re-pages a few hours later.
    st.detector.reset();
    this.alerts.push(alert);
    this.opts.onAlert?.(alert);
    return alert;
  }
}
