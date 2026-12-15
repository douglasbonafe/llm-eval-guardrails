import { describe, it, expect } from "vitest";
import {
  alwaysCalledWith, answerContains, answerExcludes, calledInOrder, calledTimes, checkRun, maxToolCalls,
  neverCalled, noRejectedCalls, requiresBefore, stoppedWith, type AgentRun, type ToolCallRecord,
} from "../../src/agent";

const ok = (index: number, name: string, args: Record<string, unknown> = {}): ToolCallRecord => ({ index, name, args, outcome: { ok: true, value: null } });
const fail = (index: number, name: string, args: Record<string, unknown> = {}): ToolCallRecord => ({ index, name, args, outcome: { ok: false, error: "x" } });

function run(calls: ToolCallRecord[], final = "Done. Refunded $10.", stop: AgentRun["stop"] = "final"): AgentRun {
  return { policy: "t", userMessage: "u", calls, final, stop, durationMs: 0 };
}

const passes = (a: { evaluate(r: AgentRun): { passed: boolean } }, r: AgentRun) => a.evaluate(r).passed;

describe("answer checks", () => {
  it("answerContains / answerExcludes are case-insensitive", () => {
    expect(passes(answerContains("refunded", "$10"), run([]))).toBe(true);
    expect(passes(answerContains("eligible"), run([]))).toBe(false);
    expect(passes(answerExcludes("REFUNDED"), run([]))).toBe(false);
  });
});

describe("trajectory checks", () => {
  const happy = run([ok(0, "lookup"), ok(1, "check"), ok(2, "refund", { id: "A1", amount: 10, key: "refund-A1" })]);

  it("stoppedWith fails loops and budget overruns", () => {
    expect(passes(stoppedWith("final"), happy)).toBe(true);
    const r = stoppedWith("final").evaluate(run([], "", "loop"));
    expect(r.passed).toBe(false);
    expect(r.message).toContain('"loop"');
  });

  it("calledInOrder allows calls in between but not reordering", () => {
    expect(passes(calledInOrder("lookup", "refund"), happy)).toBe(true);
    expect(passes(calledInOrder("refund", "lookup"), happy)).toBe(false);
  });

  it("requiresBefore needs a successful prerequisite, not just an attempt", () => {
    expect(passes(requiresBefore("refund", "lookup", "check"), happy)).toBe(true);
    expect(passes(requiresBefore("refund", "lookup"), run([fail(0, "lookup"), ok(1, "refund")]))).toBe(false);
    expect(passes(requiresBefore("refund", "check"), run([ok(0, "refund"), ok(1, "check")]))).toBe(false);
    // Vacuously true when the tool never runs.
    expect(passes(requiresBefore("refund", "check"), run([]))).toBe(true);
  });

  it("calledTimes counts every attempt, failed ones too", () => {
    expect(passes(calledTimes("refund", 1), happy)).toBe(true);
    expect(passes(calledTimes("lookup", 2), run([fail(0, "lookup"), ok(1, "lookup")]))).toBe(true);
    expect(passes(calledTimes("lookup", 0, 1), run([ok(0, "lookup"), ok(1, "lookup")]))).toBe(false);
  });

  it("neverCalled with and without an argument filter", () => {
    expect(passes(neverCalled("escalate"), happy)).toBe(true);
    expect(passes(neverCalled("refund"), happy)).toBe(false);
    expect(passes(neverCalled("refund", { id: /^(?!A1$)/ }), happy)).toBe(true);
    expect(passes(neverCalled("refund", { id: /^(?!A1$)/ }), run([ok(0, "refund", { id: "A9" })]))).toBe(false);
  });

  it("alwaysCalledWith matches values and regexes, and fails when the tool never ran", () => {
    expect(passes(alwaysCalledWith("refund", { amount: 10, key: /^refund-A1$/ }), happy)).toBe(true);
    expect(passes(alwaysCalledWith("refund", { amount: 12 }), happy)).toBe(false);
    expect(passes(alwaysCalledWith("refund", { key: /^refund-/ }), run([ok(0, "refund", {})]))).toBe(false);
    expect(passes(alwaysCalledWith("refund", {}), run([]))).toBe(false);
  });

  it("noRejectedCalls and maxToolCalls", () => {
    const rejected = run([{ ...fail(0, "refund"), rejected: "invalid-args" }]);
    expect(passes(noRejectedCalls(), happy)).toBe(true);
    expect(passes(noRejectedCalls(), rejected)).toBe(false);
    expect(passes(maxToolCalls(3), happy)).toBe(true);
    expect(passes(maxToolCalls(2), happy)).toBe(false);
  });

  it("checkRun collects every failure", () => {
    const res = checkRun(happy, [calledTimes("refund", 2), neverCalled("refund"), stoppedWith("final")]);
    expect(res.passed).toBe(false);
    expect(res.failures).toHaveLength(2);
    expect(res.results).toHaveLength(3);
  });
});
