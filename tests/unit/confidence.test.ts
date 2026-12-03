import { describe, it, expect } from "vitest";
import { computeConfidence } from "../../src/eval/confidence";
import type { AssertionResult } from "../../src/types";

const ar = (passed: boolean, score: number, threshold?: number): AssertionResult => ({
  type: "test",
  passed,
  score,
  threshold,
  message: "",
});

// Expected values are worked out by hand from the documented formula:
//   margin    = mean(|score - boundary| / (passed ? 1 - boundary : boundary)), boundary defaults to 0.5
//   agreement = 1 - min(1, 4 * variance(scores))
//   logprob   = exp(avgLogprob), clamped to [0, 1]
//   confidence = weighted mean with weights margin 0.5, agreement 0.2, logprob 0.3 (logprob only when reported)
describe("computeConfidence", () => {
  it("returns 0 for no assertions", () => {
    expect(computeConfidence([])).toBe(0);
  });

  it("single assertion, no logprob: margin 0.6, agreement 1 -> (0.3 + 0.2) / 0.7", () => {
    expect(computeConfidence([ar(true, 0.8, 0.5)])).toBeCloseTo(0.5 / 0.7, 10);
  });

  it("uses 0.5 as the boundary when an assertion has no threshold", () => {
    // margin = |0.75 - 0.5| / 0.5 = 0.5 -> (0.25 + 0.2) / 0.7
    expect(computeConfidence([ar(true, 0.75)])).toBeCloseTo(0.45 / 0.7, 10);
  });

  it("measures a failing margin against the boundary, not against 1 - boundary", () => {
    // failed at 0.4 with boundary 0.5: margin = 0.1 / 0.5 = 0.2 -> (0.1 + 0.2) / 0.7
    expect(computeConfidence([ar(false, 0.4, 0.5)])).toBeCloseTo(0.3 / 0.7, 10);
  });

  it("with an asymmetric boundary, a failing margin is scaled by the boundary itself", () => {
    // failed at 0.5 with boundary 0.75: margin = 0.25 / 0.75 = 1/3 (scaling by 1 - 0.75 would give 1)
    expect(computeConfidence([ar(false, 0.5, 0.75)])).toBeCloseTo((0.5 / 3 + 0.2) / 0.7, 10);
  });

  it("two maximally disagreeing assertions: margin 1, agreement 0 -> 0.5 / 0.7", () => {
    // scores [1, 0]: variance 0.25, 4 * 0.25 = 1 -> agreement 0
    expect(computeConfidence([ar(true, 1, 0.5), ar(false, 0, 0.5)])).toBeCloseTo(0.5 / 0.7, 10);
  });

  it("partial disagreement lowers agreement proportionally", () => {
    // scores [0.9, 0.7], threshold 0.5: margins 0.8 and 0.4 -> 0.6; variance 0.01 -> agreement 0.96
    // (0.6 * 0.5 + 0.96 * 0.2) / 0.7 = 0.492 / 0.7
    expect(computeConfidence([ar(true, 0.9, 0.5), ar(true, 0.7, 0.5)])).toBeCloseTo(0.492 / 0.7, 10);
  });

  it("adds the model logprob with weight 0.3 when the provider reports it", () => {
    // margin 0.6, agreement 1, exp(ln 0.9) = 0.9 -> 0.3 + 0.2 + 0.27 = 0.77 (weights now sum to 1)
    const c = computeConfidence([ar(true, 0.8, 0.5)], { text: "x", model: "m", avgLogprob: Math.log(0.9) });
    expect(c).toBeCloseTo(0.77, 10);
  });

  it("a low model logprob pulls a decisive verdict down", () => {
    // margin 1, agreement 1, exp(ln 0.1) = 0.1 -> 0.5 + 0.2 + 0.03 = 0.73
    const c = computeConfidence([ar(true, 1, 0.5)], { text: "x", model: "m", avgLogprob: Math.log(0.1) });
    expect(c).toBeCloseTo(0.73, 10);
  });

  it("clamps a positive logprob to probability 1", () => {
    const c = computeConfidence([ar(true, 0.8, 0.5)], { text: "x", model: "m", avgLogprob: 0.5 });
    expect(c).toBeCloseTo(0.3 + 0.2 + 0.3, 10);
  });

  it("treats a zero-width range (threshold 1, score 1) as full margin", () => {
    expect(computeConfidence([ar(true, 1, 1)])).toBeCloseTo(1, 10);
  });
});
