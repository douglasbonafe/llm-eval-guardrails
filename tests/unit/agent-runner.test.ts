import { describe, it, expect } from "vitest";
import { MockToolbox, runAgent, stableJson, type AgentAction, type AgentPolicy, type ToolDefinition } from "../../src/agent";

const ping: ToolDefinition = { name: "ping", description: "", input: { type: "object", properties: { n: { type: "integer" } } }, handler: () => "pong" };

/** Plays back a fixed list of actions; after the list ends, repeats the last one. */
function scripted(actions: AgentAction[]): AgentPolicy {
  let i = 0;
  return { name: "scripted", next: async () => actions[Math.min(i++, actions.length - 1)] };
}

describe("runAgent", () => {
  it("runs tools until the agent answers", async () => {
    const run = await runAgent({
      policy: scripted([{ type: "tool", name: "ping", args: {} }, { type: "final", text: "done" }]),
      toolbox: new MockToolbox([ping]),
      userMessage: "go",
    });
    expect(run.stop).toBe("final");
    expect(run.final).toBe("done");
    expect(run.calls.map((c) => c.name)).toEqual(["ping"]);
  });

  it("stops an agent that repeats the same call, after maxIdenticalCalls executions", async () => {
    const run = await runAgent({
      policy: scripted([{ type: "tool", name: "ping", args: { n: 1 } }]),
      toolbox: new MockToolbox([ping]),
      userMessage: "go",
      maxIdenticalCalls: 3,
    });
    expect(run.stop).toBe("loop");
    expect(run.calls).toHaveLength(3);
    expect(run.final).toBe("");
    expect(run.stopDetail).toContain("requested 4 times");
  });

  it("treats argument order as irrelevant when spotting repeats", async () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }));
  });

  it("stops an agent that never repeats itself but never finishes, at maxSteps", async () => {
    let n = 0;
    const policy: AgentPolicy = { name: "wanderer", next: async () => ({ type: "tool", name: "ping", args: { n: n++ } }) };
    const run = await runAgent({ policy, toolbox: new MockToolbox([ping]), userMessage: "go", maxSteps: 5 });
    expect(run.stop).toBe("max-steps");
    expect(run.calls).toHaveLength(5);
  });

  it("reports a throwing policy as policy-error instead of crashing the suite", async () => {
    const policy: AgentPolicy = { name: "broken", next: async () => { throw new Error("429 rate limited"); } };
    const run = await runAgent({ policy, toolbox: new MockToolbox([ping]), userMessage: "go" });
    expect(run).toMatchObject({ stop: "policy-error", stopDetail: "429 rate limited", final: "" });
  });
});
