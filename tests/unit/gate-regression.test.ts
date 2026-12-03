import { describe, it, expect } from "vitest";
import { evaluateGate } from "../../src/guardrail/quality-gate";
import { detectRegressions } from "../../src/snapshot/regression";
import type { Snapshot } from "../../src/snapshot/snapshot-store";
import type { CaseResult, EvalRunResult } from "../../src/types";

// Runs are built by hand here, so every expectation below is independent of the runner.
function caseResult(caseId: string, passed: boolean, score: number, output = caseId, tags?: string[]): CaseResult {
  return { caseId, traceId: `t-${caseId}`, passed, score, confidence: 1, output, assertions: [], tags, durationMs: 0 };
}
function run(cases: CaseResult[], meanConfidence = 1): EvalRunResult {
  const passed = cases.filter((c) => c.passed).length;
  return {
    runId: "r",
    startedAt: "",
    finishedAt: "",
    total: cases.length,
    passed,
    failed: cases.length - passed,
    passRate: passed / cases.length,
    meanScore: 0,
    meanConfidence,
    cases,
  };
}
const snap = (cases: Record<string, { passed: boolean; score: number; output?: string }>): Snapshot => ({
  version: "base",
  createdAt: "",
  cases: Object.fromEntries(
    Object.entries(cases).map(([id, c]) => [id, { output: c.output ?? id, passed: c.passed, score: c.score, confidence: 1 }]),
  ),
});
const T = { minPassRate: 0.9, minConfidence: 0.6, maxRegressions: 0 };

describe("evaluateGate thresholds", () => {
  const tenCases = (failing: number) =>
    Array.from({ length: 10 }, (_, i) => caseResult(`c${i}`, i >= failing, i >= failing ? 1 : 0));

  it("passes at exactly the minimum pass rate and fails one case below it", () => {
    expect(evaluateGate(run(tenCases(1)), T).passed).toBe(true); // 0.9 >= 0.9
    const below = evaluateGate(run(tenCases(2)), T); // 0.8
    expect(below.passed).toBe(false);
    expect(below.violations).toEqual([
      expect.objectContaining({ rule: "pass-rate", actual: 0.8, limit: 0.9, message: "Pass rate 80.0% is below the minimum 90.0%" }),
    ]);
  });

  it("passes at exactly the confidence floor and fails just below it", () => {
    expect(evaluateGate(run(tenCases(0), 0.6), T).passed).toBe(true);
    const v = evaluateGate(run(tenCases(0), 0.59), T).violations;
    expect(v.map((x) => x.rule)).toEqual(["confidence"]);
  });

  it("allows up to maxRegressions and names the regressed cases past it", () => {
    const base = snap({ a: { passed: true, score: 1 }, b: { passed: true, score: 1 } });
    const cur = run([caseResult("a", false, 0), caseResult("b", false, 0)]);
    const report = detectRegressions(base, cur);
    expect(evaluateGate(cur, { minPassRate: 0, minConfidence: 0, maxRegressions: 2 }, report).passed).toBe(true);
    const gate = evaluateGate(cur, { minPassRate: 0, minConfidence: 0, maxRegressions: 1 }, report);
    expect(gate.violations).toEqual([
      expect.objectContaining({ rule: "regressions", actual: 2, limit: 1, message: "2 regression(s) exceed the max allowed 1: a, b" }),
    ]);
    expect(gate.metrics.regressions).toBe(2);
  });

  it("counts only failed cases tagged critical against maxCriticalFailures", () => {
    const cases = [
      caseResult("leak", false, 0, "", ["critical"]),
      caseResult("tone", false, 0, "", ["quality"]),
      caseResult("pii", true, 1, "", ["critical"]),
      ...Array.from({ length: 17 }, (_, i) => caseResult(`ok${i}`, true, 1)),
    ];
    const gate = evaluateGate(run(cases), T); // pass rate 18/20 = 0.9
    expect(gate.violations).toEqual([
      expect.objectContaining({ rule: "critical", actual: 1, limit: 0, message: "1 critical case(s) failed (max 0): leak" }),
    ]);
    expect(gate.summary).toBe("Quality gate FAILED — 1 violation(s): critical");
  });
});

describe("detectRegressions", () => {
  it("classifies pass->fail, score drops past tolerance, improvements, added, removed and changed output", () => {
    const base = snap({
      broke: { passed: true, score: 1 },
      dropped: { passed: true, score: 1 },
      wobble: { passed: true, score: 1 },
      fixed: { passed: false, score: 0 },
      gone: { passed: true, score: 1 },
      reworded: { passed: true, score: 1, output: "old text" },
    });
    const cur = run([
      caseResult("broke", false, 0),
      caseResult("dropped", true, 0.8), // drop 0.2 > default tolerance 0.1
      caseResult("wobble", true, 0.95), // drop 0.05 <= tolerance
      caseResult("fixed", true, 1),
      caseResult("new-case", true, 1),
      caseResult("reworded", true, 1, "new text"),
    ]);
    const r = detectRegressions(base, cur);
    expect(r.regressions.map((d) => d.caseId)).toEqual(["broke", "dropped"]);
    expect(r.regressions[1]).toMatchObject({ baselineScore: 1, currentScore: 0.8, scoreDelta: -0.2 });
    expect(r.improvements.map((d) => d.caseId)).toEqual(["fixed"]);
    expect(r.added).toEqual(["new-case"]);
    expect(r.removed).toEqual(["gone"]);
    expect(r.outputChanged).toEqual(["reworded"]);
    expect(r.hasRegressions).toBe(true);
  });

  it("honours a custom score-drop tolerance", () => {
    const base = snap({ a: { passed: true, score: 1 } });
    const cur = run([caseResult("a", true, 0.8)]);
    expect(detectRegressions(base, cur, { scoreDropTolerance: 0.25 }).regressions).toEqual([]);
    expect(detectRegressions(base, cur, { scoreDropTolerance: 0.1 }).regressions).toHaveLength(1);
  });

  it("reports no regressions when nothing changed", () => {
    const base = snap({ a: { passed: true, score: 1 } });
    const r = detectRegressions(base, run([caseResult("a", true, 1)]));
    expect(r).toMatchObject({ regressions: [], improvements: [], added: [], removed: [], outputChanged: [], hasRegressions: false });
  });
});
