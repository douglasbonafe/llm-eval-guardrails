import { describe, it, expect } from "vitest";
import { runCostScenarios } from "../../examples/cost-budget";

describe("cost budget on the Trailhead Assist case set", () => {
  it("passes the baseline and the cheaper model, blocks every cost regression", async () => {
    const { results } = await runCostScenarios();
    const outcome = Object.fromEntries(results.map((r) => [r.name, r.passed ? "pass" : "block"]));
    expect(outcome).toEqual({
      baseline: "pass",
      "few-shot": "block",
      "self-check": "block",
      "retry-on-bad-json": "block",
      "swap-to-haiku": "pass",
      "swap-to-opus": "block",
    });
    for (const r of results) expect(r.passed ? "pass" : "block").toBe(r.expect);
  });

  it("blocks each regression for the reason it introduced", async () => {
    const { results } = await runCostScenarios();
    const rules = (name: string) => new Set(results.find((r) => r.name === name)!.violations.map((v) => v.split(":")[0]));
    expect(rules("retry-on-bad-json").has("calls-per-task")).toBe(true);
    expect(rules("self-check").has("baseline-increase")).toBe(true);
    expect(rules("swap-to-opus").has("baseline-increase")).toBe(true);
    expect(rules("few-shot").has("cost-per-task")).toBe(true);
  });
});
