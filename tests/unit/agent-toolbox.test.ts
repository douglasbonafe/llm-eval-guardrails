import { describe, it, expect } from "vitest";
import { MockToolbox, validateArgs, type ToolDefinition } from "../../src/agent";

const echo: ToolDefinition = {
  name: "echo",
  description: "returns its input",
  input: { type: "object", properties: { text: { type: "string" }, n: { type: "integer" } }, required: ["text"], additionalProperties: false },
  handler: (args) => ({ echoed: args.text }),
};
const boom: ToolDefinition = {
  name: "boom",
  description: "always throws",
  input: { type: "object", properties: {} },
  handler: () => {
    throw new Error("kaboom");
  },
};

describe("MockToolbox", () => {
  it("runs the handler and records the call", async () => {
    const tb = new MockToolbox([echo]);
    const rec = await tb.call("echo", { text: "hi" });
    expect(rec).toEqual({ index: 0, name: "echo", args: { text: "hi" }, outcome: { ok: true, value: { echoed: "hi" } } });
    expect(tb.calls).toHaveLength(1);
  });

  it("rejects unknown tools and invalid arguments without calling the handler, and records both", async () => {
    const tb = new MockToolbox([echo]);
    expect((await tb.call("nope", {})).rejected).toBe("unknown-tool");
    const bad = await tb.call("echo", { text: 3 });
    expect(bad.rejected).toBe("invalid-args");
    expect(bad.outcome).toEqual({ ok: false, error: 'invalid arguments: "text" must be string' });
    expect(tb.calls.map((c) => c.index)).toEqual([0, 1]);
  });

  it("turns a throwing handler into an error outcome", async () => {
    const tb = new MockToolbox([boom]);
    expect((await tb.call("boom", {})).outcome).toEqual({ ok: false, error: "kaboom" });
  });

  it("failNext fails exactly N calls, then recovers", async () => {
    const tb = new MockToolbox([echo]).failNext("echo", { error: "503" }, 2);
    const outcomes = [];
    for (let i = 0; i < 3; i++) outcomes.push((await tb.call("echo", { text: "x" })).outcome.ok);
    expect(outcomes).toEqual([false, false, true]);
    expect(tb.calls[0].outcome).toEqual({ ok: false, error: "503" });
  });

  it("failAlways fails every call, timeouts included, without waiting", async () => {
    const tb = new MockToolbox([echo]).failAlways("echo", { timeout: true });
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) expect((await tb.call("echo", { text: "x" })).outcome).toEqual({ ok: false, error: "echo timed out" });
    expect(Date.now() - t0).toBeLessThan(100);
  });

  it("refuses to script faults for a tool that does not exist, and duplicate tool names", () => {
    expect(() => new MockToolbox([echo]).failNext("ech0", { error: "x" })).toThrow(/unknown tool/);
    expect(() => new MockToolbox([echo, echo])).toThrow(/duplicate/);
  });
});

describe("validateArgs", () => {
  it.each([
    [{ text: "a" }, null],
    [{ text: "a", n: 2 }, null],
    [{}, 'missing "text"'],
    [{ text: "a", n: 1.5 }, '"n" must be integer'],
    [{ text: "a", extra: true }, 'unexpected "extra"'],
  ])("%j -> %s", (args, expected) => {
    expect(validateArgs(echo.input, args)).toBe(expected);
  });

  it("allows extra keys when the schema is open", () => {
    expect(validateArgs({ type: "object", properties: {} }, { anything: 1 })).toBeNull();
  });
});
