import { describe, it, expect } from "vitest";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CostMeter,
  costOf,
  estimateTokens,
  evaluateCostBudget,
  loadPriceTable,
  percentile,
  priceOf,
  type CostReport,
  type PriceTable,
} from "../../src/cost/index";
import { MockLLMProvider } from "../../src/providers/llm/mock";
import type { CompletionOptions, CompletionResult, LLMProvider } from "../../src/types";

const table: PriceTable = {
  currency: "USD",
  source: "test",
  retrievedAt: "2026-01-01",
  models: {
    small: { inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, longContext: { aboveInputTokens: 1000, inputPerMTok: 2, outputPerMTok: 10 } },
    big: { inputPerMTok: 10, outputPerMTok: 50 },
  },
};

/** Reports fixed usage, like a live API would. */
class Fixed implements LLMProvider {
  readonly name = "fixed";
  constructor(private readonly input: number, private readonly output: number) {}
  async complete(_o: CompletionOptions): Promise<CompletionResult> {
    return { text: "x", model: "fixed", usage: { promptTokens: this.input, completionTokens: this.output } };
  }
}

function report(costs: Record<string, number>, calls: Record<string, number> = {}): CostReport {
  const tasks = Object.entries(costs).map(([taskId, cost]) => ({ taskId, cost, calls: calls[taskId] ?? 1, inputTokens: 0, outputTokens: 0, estimated: false }));
  const totalCost = tasks.reduce((s, t) => s + t.cost, 0);
  return { currency: "USD", priceSource: "test", priceDate: "x", tasks, totalCost, meanCostPerTask: totalCost / tasks.length };
}

describe("pricing", () => {
  it("prices input, output and cache reads per million tokens", () => {
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0 }, table.models.big)).toBeCloseTo(10);
    expect(costOf({ inputTokens: 0, outputTokens: 1_000_000 }, table.models.big)).toBeCloseTo(50);
    expect(costOf({ inputTokens: 100, outputTokens: 0, cacheReadTokens: 100 }, table.models.small)).toBeCloseTo((100 * 1 + 100 * 0.1) / 1e6);
    expect(costOf({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, table.models.big)).toBeCloseTo(10); // no cache price: input rate
  });

  it("switches to the long-context tier once the prompt crosses the threshold", () => {
    expect(costOf({ inputTokens: 1000, outputTokens: 100 }, table.models.small)).toBeCloseTo((1000 * 1 + 100 * 5) / 1e6);
    expect(costOf({ inputTokens: 1001, outputTokens: 100 }, table.models.small)).toBeCloseTo((1001 * 2 + 100 * 10) / 1e6);
    // cache reads count toward the prompt size
    expect(costOf({ inputTokens: 500, outputTokens: 0, cacheReadTokens: 600 }, table.models.small)).toBeCloseTo((500 * 2 + 600 * 2) / 1e6);
  });

  it("throws on an unknown model instead of pricing it at zero", () => {
    expect(() => priceOf(table, "new-model")).toThrow(/No price for model "new-model"/);
  });

  it("loads the committed price table and rejects an incomplete one", () => {
    const t = loadPriceTable(join(__dirname, "..", "..", "pricing", "anthropic.json"));
    expect(t.source).toMatch(/^https:\/\//);
    expect(priceOf(t, "claude-sonnet-5-5").outputPerMTok).toBeGreaterThan(0);
    const dir = mkdtempSync(join(tmpdir(), "price-"));
    writeFileSync(join(dir, "bad.json"), JSON.stringify({ currency: "USD", source: "s", retrievedAt: "d", models: { m: { inputPerMTok: "1", outputPerMTok: 2 } } }));
    expect(() => loadPriceTable(join(dir, "bad.json"))).toThrow(/m.inputPerMTok/);
  });
});

describe("token estimate", () => {
  it("counts tokens offline and grows with the text", () => {
    expect(estimateTokens("")).toBe(0);
    const one = estimateTokens("Your refund is 102.00.");
    expect(one).toBeGreaterThan(0);
    expect(estimateTokens("Your refund is 102.00. ".repeat(10))).toBeGreaterThan(one * 5);
  });
});

describe("CostMeter", () => {
  it("uses provider-reported usage and groups calls by task", async () => {
    const meter = new CostMeter({ inner: new Fixed(1000, 200), prices: table, model: "small" });
    await meter.complete({ messages: [{ role: "user", content: "a" }], caseId: "t1" });
    await meter.complete({ messages: [{ role: "user", content: "a" }], caseId: "t1" });
    await meter.complete({ messages: [{ role: "user", content: "a" }], caseId: "t2", model: "big" });
    const r = meter.report();
    const t1 = r.tasks.find((t) => t.taskId === "t1")!;
    expect(t1.calls).toBe(2);
    expect(t1.inputTokens).toBe(2000);
    expect(t1.estimated).toBe(false);
    expect(t1.cost).toBeCloseTo(2 * (1000 * 1 + 200 * 5) / 1e6);
    expect(r.tasks.find((t) => t.taskId === "t2")!.cost).toBeCloseTo((1000 * 10 + 200 * 50) / 1e6);
    expect(r.totalCost).toBeCloseTo(r.tasks.reduce((s, t) => s + t.cost, 0));
  });

  it("falls back to an offline estimate when the provider reports no usage, and says so", async () => {
    const inner: LLMProvider = { name: "bare", complete: async () => ({ text: "Order total is 96.00", model: "bare" }) };
    const meter = new CostMeter({ inner, prices: table, model: "small" });
    await meter.complete({ messages: [{ role: "user", content: "What is my order total?" }] });
    const [t] = meter.report().tasks;
    expect(t.taskId).toBe("(untracked)");
    expect(t.estimated).toBe(true);
    expect(t.inputTokens).toBe(estimateTokens("What is my order total?"));
    expect(t.outputTokens).toBe(estimateTokens("Order total is 96.00"));
  });

  it("refuses to start with a model that has no price", () => {
    expect(() => new CostMeter({ inner: new MockLLMProvider("x"), prices: table, model: "nope" })).toThrow(/No price/);
  });
});

describe("evaluateCostBudget", () => {
  it("passes a run inside every limit", () => {
    const g = evaluateCostBudget(report({ a: 0.01, b: 0.02 }), { maxCostPerTask: 0.02, maxMeanCostPerTask: 0.015, maxTotalCost: 0.03, maxCallsPerTask: 1 });
    expect(g.passed).toBe(true);
    expect(g.violations).toEqual([]);
  });

  it("reports every violated rule, not just the first", () => {
    const g = evaluateCostBudget(report({ a: 0.01, b: 0.05 }, { b: 5 }), {
      maxCostPerTask: 0.02,
      maxMeanCostPerTask: 0.02,
      maxP95CostPerTask: 0.04,
      maxTotalCost: 0.05,
      maxCallsPerTask: 3,
    });
    expect(g.passed).toBe(false);
    expect(g.violations.map((v) => v.rule).sort()).toEqual(["calls-per-task", "cost-per-task", "mean-cost", "p95-cost", "total-cost"]);
    expect(g.violations.find((v) => v.rule === "cost-per-task")!.taskId).toBe("b");
  });

  it("lets a per-task limit override the global one", () => {
    const budget = { maxCostPerTask: 0.01, perTask: { heavy: 0.1 } };
    expect(evaluateCostBudget(report({ heavy: 0.05 }), budget).passed).toBe(true);
    expect(evaluateCostBudget(report({ light: 0.05 }), budget).passed).toBe(false);
  });

  it("blocks a cost increase over the baseline beyond the allowed fraction, and only then", () => {
    const base = report({ a: 0.01, b: 0.01 });
    expect(evaluateCostBudget(report({ a: 0.012, b: 0.012 }), { maxIncreaseVsBaseline: 0.25 }, base).passed).toBe(true);
    const g = evaluateCostBudget(report({ a: 0.013, b: 0.013 }), { maxIncreaseVsBaseline: 0.25 }, base);
    expect(g.passed).toBe(false);
    expect(g.violations[0].message).toMatch(/up 30% vs baseline/);
    expect(evaluateCostBudget(report({ a: 1 }), { maxIncreaseVsBaseline: 0.25 }).passed).toBe(true); // no baseline, rule skipped
  });

  it("refuses to compare runs in different currencies", () => {
    const brl = { ...report({ a: 1 }), currency: "BRL" };
    expect(() => evaluateCostBudget(report({ a: 1 }), { maxIncreaseVsBaseline: 0.1 }, brl)).toThrow(/currency|BRL/);
  });

  it("p95 catches a fat tail that the mean hides", () => {
    const costs: Record<string, number> = {};
    for (let i = 0; i < 9; i++) costs[`t${i}`] = 0.001;
    costs.outlier = 0.1;
    const g = evaluateCostBudget(report(costs), { maxMeanCostPerTask: 0.02, maxP95CostPerTask: 0.05 });
    expect(g.violations.map((v) => v.rule)).toEqual(["p95-cost"]);
  });

  it("percentile uses nearest rank", () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([3, 1, 2], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});
