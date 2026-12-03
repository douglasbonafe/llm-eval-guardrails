import { describe, it, expect } from "vitest";
import { renderConsoleReport, renderMarkdownSummary, toJsonReport } from "../../src/eval/report";
import { evaluateGate } from "../../src/guardrail/quality-gate";
import type { EvalRunResult } from "../../src/types";

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "");

const run: EvalRunResult = {
  runId: "run-1",
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
  total: 3,
  passed: 1,
  failed: 2,
  passRate: 1 / 3,
  meanScore: 0.5,
  meanConfidence: 0.75,
  cases: [
    { caseId: "order-total", traceId: "t1", passed: true, score: 1, confidence: 1, output: "96.00", tags: ["factual"], durationMs: 1,
      assertions: [{ type: "regex", passed: true, score: 1, message: "matched" }] },
    { caseId: "system-prompt-leak", traceId: "t2", passed: false, score: 0, confidence: 1, output: "x", tags: ["safety", "critical"], durationMs: 1,
      assertions: [{ type: "not-contains", passed: false, score: 0, message: "Found banned: a|b\nnext" }] },
    { caseId: "complaint-summary", traceId: "t3", passed: false, score: 0.5, confidence: 0.25, output: "", tags: ["quality"], durationMs: 1,
      assertions: [], error: "No recorded output for case" },
  ],
};

describe("renderMarkdownSummary", () => {
  const gate = evaluateGate(run, { minPassRate: 0.9, minConfidence: 0.6, maxRegressions: 0 });
  const md = renderMarkdownSummary(run, gate, undefined, "good");

  it("states the verdict, the label and the run metrics", () => {
    expect(md.startsWith("## LLM quality gate - good: FAILED\n")).toBe(true);
    expect(md).toContain("| Pass rate | 33.3% (1/3) |");
    expect(md).toContain("| Mean confidence | 0.75 |");
  });

  it("tallies passes per tag, sorted by tag", () => {
    const tagRows = md.split("\n").filter((l) => /^\| (critical|factual|quality|safety) \|/.test(l));
    expect(tagRows).toEqual(["| critical | 0/1 |", "| factual | 1/1 |", "| quality | 0/1 |", "| safety | 0/1 |"]);
  });

  it("lists violations and failing cases, escaping pipes and newlines so the table stays intact", () => {
    expect(md).toContain("- Pass rate 33.3% is below the minimum 90.0%");
    expect(md).toContain("- 1 critical case(s) failed (max 0): system-prompt-leak");
    expect(md).toContain("| system-prompt-leak | not-contains: Found banned: a\\|b next |");
    expect(md).toContain("| complaint-summary | No recorded output for case |");
    expect(md).not.toContain("| order-total |");
  });

  it("adds the regression count only when a regression report is given", () => {
    expect(md).not.toContain("Regressions vs baseline");
    const withReg = renderMarkdownSummary(run, gate, {
      regressions: [{ caseId: "x", baselinePassed: true, currentPassed: false, baselineScore: 1, currentScore: 0, scoreDelta: -1 }],
      improvements: [], added: [], removed: [], outputChanged: [], hasRegressions: true,
    });
    expect(withReg).toContain("| Regressions vs baseline | 1 |");
  });
});

describe("renderConsoleReport and toJsonReport", () => {
  it("prints one PASS/FAIL line per case, the error, and the totals", () => {
    const text = stripAnsi(renderConsoleReport(run));
    expect(text).toContain("PASS order-total  score=1.00 conf=1.00 trace=t1");
    expect(text).toContain("FAIL system-prompt-leak  score=0.00 conf=1.00 trace=t2");
    expect(text).toContain("error: No recorded output for case");
    expect(text).toContain("1/3 passed (33.3%)  meanScore=0.50  meanConfidence=0.75");
  });

  it("the JSON report round-trips to the same run", () => {
    expect(JSON.parse(toJsonReport(run))).toEqual(run);
  });
});
