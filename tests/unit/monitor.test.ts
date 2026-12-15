import { describe, it, expect } from "vitest";
import {
  BernoulliCusum,
  OnlineMonitor,
  Sampler,
  WindowRateDetector,
  calibrateCusumThreshold,
  estimateArl0,
  evaluationEvent,
  hashToUnit,
  mulberry32,
  redact,
  runLength,
  toOtelAttributes,
  type LlmSpan,
} from "../../src";

const span = (over: Partial<LlmSpan> = {}): LlmSpan => ({
  traceId: "abc",
  spanId: "s1",
  startTimeMs: 0,
  durationMs: 10,
  operation: "chat",
  provider: "anthropic",
  requestModel: "m",
  segment: "rag",
  promptVersion: "v1",
  ...over,
});

describe("span mapping", () => {
  it("uses the OpenTelemetry GenAI attribute names and leaves content out by default", () => {
    const attrs = toOtelAttributes(span({ inputTokens: 12, outputTokens: 3, finishReasons: ["stop"], output: "hi" }));
    expect(attrs).toEqual({
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": "anthropic",
      "gen_ai.request.model": "m",
      "gen_ai.usage.input_tokens": 12,
      "gen_ai.usage.output_tokens": 3,
      "gen_ai.response.finish_reasons": ["stop"],
      "app.segment": "rag",
      "app.prompt.version": "v1",
    });
  });

  it("redacts PII when content is included", () => {
    const attrs = toOtelAttributes(span({ output: "card 4111 1111 1111 1111, ssn 123-45-6789, cpf 123.456.789-09, a@b.com" }), {
      includeContent: true,
    });
    expect(attrs["gen_ai.output.messages"]).toBe("card [CARD], ssn [SSN], cpf [CPF], [EMAIL]");
  });

  it("does not mangle ordinary numbers", () => {
    expect(redact("Order TH-20502 costs $86.50 and ships in 5 to 7 days")).toBe("Order TH-20502 costs $86.50 and ships in 5 to 7 days");
  });

  it("builds a gen_ai.evaluation.result event", () => {
    const e = evaluationEvent(span(), { name: "judge.helpful", passed: false, score: 0.25, explanation: "rude" }, 5);
    expect(e).toEqual({
      name: "gen_ai.evaluation.result",
      traceId: "abc",
      spanId: "s1",
      timeMs: 5,
      attributes: {
        "gen_ai.evaluation.name": "judge.helpful",
        "gen_ai.evaluation.score.value": 0.25,
        "gen_ai.evaluation.score.label": "fail",
        "gen_ai.evaluation.explanation": "rude",
      },
    });
  });
});

describe("Sampler", () => {
  it("hash sampling is deterministic and close to the configured rate", () => {
    expect(hashToUnit("trace-1")).toBe(hashToUnit("trace-1"));
    const s = new Sampler({ baseRate: 0.05 });
    let n = 0;
    for (let i = 0; i < 100_000; i++) if (s.decide(span({ traceId: `t-${i}` })).sampled) n++;
    // 5% of 100k = 5,000; binomial sd is about 69, so +-300 is over 4 sd.
    expect(Math.abs(n - 5000)).toBeLessThan(300);
  });

  it("always takes errors, thumbs-down, guardrail hits and watched prompt versions", () => {
    const s = new Sampler({ baseRate: 0, watchedPromptVersions: ["v2"] });
    expect(s.decide(span({ errorType: "timeout" }))).toEqual({ sampled: true, reason: "error" });
    expect(s.decide(span({ userFeedback: "negative" }))).toEqual({ sampled: true, reason: "negative-feedback" });
    expect(s.decide(span({ guardrailFlags: ["pii"] }))).toEqual({ sampled: true, reason: "guardrail-flag" });
    expect(s.decide(span({ promptVersion: "v2" }))).toEqual({ sampled: true, reason: "watched-prompt-version" });
    expect(s.decide(span())).toEqual({ sampled: false, reason: "not-sampled" });
  });

  it("per-segment rates override the base rate", () => {
    const s = new Sampler({ baseRate: 0, segmentRates: { "pt-br": 1 } });
    expect(s.decide(span({ segment: "pt-br" })).sampled).toBe(true);
    expect(s.decide(span({ segment: "en" })).sampled).toBe(false);
  });

  it("caps evaluations per window, forced samples included, and refills next window", () => {
    const s = new Sampler({ baseRate: 1, maxPerWindow: 2, windowMs: 1000 });
    expect(s.decide(span({ startTimeMs: 0 })).sampled).toBe(true);
    expect(s.decide(span({ startTimeMs: 10, errorType: "x" })).sampled).toBe(true);
    expect(s.decide(span({ startTimeMs: 20, errorType: "x" }))).toEqual({ sampled: false, reason: "budget-exhausted" });
    expect(s.decide(span({ startTimeMs: 1000 })).sampled).toBe(true);
  });
});

describe("BernoulliCusum", () => {
  it("adds ln(p1/p0) on a failure and ln((1-p1)/(1-p0)) on a pass, floored at 0", () => {
    const d = new BernoulliCusum(0.04, 0.08, 10);
    const up = Math.log(2);
    const down = Math.log(0.92 / 0.96);
    expect(d.update(true).statistic).toBeCloseTo(up, 12);
    expect(d.update(false).statistic).toBeCloseTo(up + down, 12);
    expect(d.update(true).statistic).toBeCloseTo(2 * up + down, 12);
    d.reset();
    expect(d.update(false).statistic).toBe(0);
  });

  it("alarms when the sum reaches h: 4 straight failures cross h = 2.5 (4 ln 2 = 2.77)", () => {
    const d = new BernoulliCusum(0.04, 0.08, 2.5);
    expect([true, true, true].map((f) => d.update(f).alarm)).toEqual([false, false, false]);
    expect(d.update(true).alarm).toBe(true);
  });

  it("rejects a design where p1 is not above p0", () => {
    expect(() => new BernoulliCusum(0.1, 0.05, 3)).toThrow();
  });

  it("a calibrated threshold hits the false-alarm target and catches a doubling far sooner", () => {
    // Small target so the test stays fast: one false alarm per ~2,000 evaluations.
    const h = calibrateCusumThreshold(0.04, 0.08, 2000, { runs: 150, seed: 1 });
    const arl0 = estimateArl0(() => new BernoulliCusum(0.04, 0.08, h), 0.04, { runs: 300, seed: 2, cap: 40_000 });
    expect(arl0).toBeGreaterThan(1500);
    const rand = mulberry32(3);
    let total = 0;
    for (let i = 0; i < 300; i++) total += runLength(new BernoulliCusum(0.04, 0.08, h), 0.08, rand, 40_000);
    expect(total / 300).toBeLessThan(arl0 / 4);
  });
});

describe("WindowRateDetector", () => {
  it("counts failures in a rolling window and only alarms once the window is full", () => {
    const d = new WindowRateDetector(3, 1);
    expect(d.update(true)).toEqual({ alarm: false, statistic: 1, n: 1 });
    expect(d.update(true)).toEqual({ alarm: false, statistic: 2, n: 2 });
    expect(d.update(false)).toEqual({ alarm: true, statistic: 2, n: 3 });
    expect(d.update(false)).toEqual({ alarm: false, statistic: 1, n: 4 });
  });

  it("with step = window it behaves like a batch (hourly) check", () => {
    const d = new WindowRateDetector(2, 0, 2);
    expect(d.update(true).alarm).toBe(false);
    expect(d.update(false).alarm).toBe(true);
    expect(d.update(false).alarm).toBe(false); // mid-batch: not checked
    expect(d.update(false).alarm).toBe(false);
  });
});

describe("OnlineMonitor", () => {
  it("feeds only base-rate samples to the detectors and pages with example traces", async () => {
    const alerts: string[] = [];
    const monitor = new OnlineMonitor({
      sampler: new Sampler({ baseRate: 1 }),
      scorers: [(s) => ({ name: "fmt", passed: !(s.output ?? "").includes("BAD"), score: 1 })],
      makeDetector: () => new WindowRateDetector(2, 1),
      onAlert: (a) => alerts.push(`${a.scope}:${a.exampleTraceIds.join(",")}`),
      now: () => 0,
    });
    // A forced sample (error) that fails is scored but does not move the detectors.
    const forced = await monitor.observe(span({ traceId: "e", errorType: "timeout", output: "BAD" }));
    expect(forced.failed).toBe(true);
    expect(forced.alerts).toEqual([]);
    await monitor.observe(span({ traceId: "a", output: "BAD" }));
    const r = await monitor.observe(span({ traceId: "b", output: "BAD" }));
    expect(r.events[0].attributes["gen_ai.evaluation.score.label"]).toBe("fail");
    expect(alerts).toEqual(["global:a,b", "segment:rag:a,b"]);
    expect(monitor.counters).toEqual({ seen: 3, sampled: 3, forced: 1, scored: 3, failed: 3 });
  });

  it("can run global only", async () => {
    const monitor = new OnlineMonitor({
      sampler: new Sampler({ baseRate: 1 }),
      scorers: [() => ({ name: "x", passed: false, score: 0 })],
      makeDetector: () => new WindowRateDetector(1, 0),
      perSegment: false,
    });
    const r = await monitor.observe(span());
    expect(r.alerts.map((a) => a.scope)).toEqual(["global"]);
  });
});
