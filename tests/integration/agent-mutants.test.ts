import { describe, it, expect } from "vitest";
import { evaluate, mutationMatrix } from "../../examples/agent/mutation-matrix";
import { MUTANTS } from "../../examples/agent/trailhead-agent";
import { SCENARIOS } from "../../examples/agent/scenarios";

// Pinned independently of the example code, so a change that weakens a check cannot hide a miss.
const CAUGHT_BY_ANSWER_ON_HAPPY_PATHS = ["skips-eligibility"];
const CAUGHT_BY_ANSWER_WITH_FAULTS = [
  "claims-success-after-failure", "gives-up-on-first-error", "retries-forever", "skips-eligibility", "skips-ownership-lookup",
];

describe("refund agent: the checks are not a rubber stamp", () => {
  it("the reference agent passes every answer and trajectory check in every scenario", async () => {
    const { outcomes } = await evaluate();
    expect(outcomes.filter((o) => o.answerFailures.length + o.trajectoryFailures.length > 0)).toEqual([]);
    expect(outcomes.every((o) => o.stop === "final")).toBe(true);
  });

  it("answer and trajectory checks together catch all ten mutants", async () => {
    const m = await mutationMatrix();
    expect(m.total).toBe(10);
    expect(m.rows.filter((r) => !r.L3).map((r) => r.agent)).toEqual([]);
  });

  it("answer-only checks catch exactly the pinned subset, on happy paths and with fault injection", async () => {
    const m = await mutationMatrix();
    const names = (k: "L1" | "L2") => m.rows.filter((r) => r[k]).map((r) => r.agent.replace("mutant:", "")).sort();
    expect(names("L1")).toEqual(CAUGHT_BY_ANSWER_ON_HAPPY_PATHS);
    expect(names("L2")).toEqual(CAUGHT_BY_ANSWER_WITH_FAULTS);
  });

  it("the looping mutant is stopped by the loop guard, not by a test timeout", async () => {
    const { outcomes } = await evaluate("retries-forever");
    const down = outcomes.find((o) => o.scenario === "lookup-always-times-out")!;
    expect(down.stop).toBe("loop");
    expect(down.calls).toBe(3);
  });

  it("covers what it claims: 10 mutants, 7 scenarios, 3 with injected faults", () => {
    expect(MUTANTS).toHaveLength(10);
    expect(SCENARIOS).toHaveLength(7);
    expect(SCENARIOS.filter((s) => s.faults)).toHaveLength(3);
  });
});
