import { describe, it, expect } from "vitest";
import { SequentialPassRateTest, runSequential } from "../../src/stochastic/sequential";
import { outputDiversity, normalizeOutput } from "../../src/stochastic/diversity";
import { evaluateRepeated, runRepeated, seedFor } from "../../src/stochastic/repeat";
import { StochasticMockProvider, mulberry32, sample } from "../../src/providers/llm/stochastic-mock";
import { LocalEmbeddingProvider } from "../../src/providers/embeddings/local";
import { exactMatch, contains } from "../../src/assertions/index";
import type { EvalCase } from "../../src/types";

describe("SequentialPassRateTest (SPRT)", () => {
  const opts = { goodRate: 0.95, badRate: 0.7, falsePassRate: 0.05, falseFailRate: 0.05 };
  it("uses Wald's boundaries", () => {
    const t = new SequentialPassRateTest(opts);
    expect(t.upper).toBeCloseTo(Math.log(0.95 / 0.05), 12);
    expect(t.lower).toBeCloseTo(Math.log(0.05 / 0.95), 12);
  });
  it("passes a clean streak after ceil(upper / ln(0.95/0.7)) = 10 runs", () => {
    const t = new SequentialPassRateTest(opts);
    let s = t.state();
    let n = 0;
    while (s.verdict === "continue") {
      s = t.observe(true);
      n++;
    }
    expect(s.verdict).toBe("pass");
    expect(n).toBe(Math.ceil(Math.log(19) / Math.log(0.95 / 0.7)));
    expect(n).toBe(10);
  });
  it("fails after two failures in a row from the start", () => {
    // each failure adds ln(0.05/0.3) = -1.79; the lower bound is -2.94
    const t = new SequentialPassRateTest(opts);
    expect(t.observe(false).verdict).toBe("continue");
    expect(t.observe(false).verdict).toBe("fail");
  });
  it("ignores observations after a decision", () => {
    const t = new SequentialPassRateTest(opts);
    t.observe(false);
    t.observe(false);
    expect(t.observe(true).runs).toBe(2);
  });
  it("gives up as inconclusive at maxRuns", () => {
    const t = new SequentialPassRateTest({ ...opts, maxRuns: 3 });
    t.observe(true);
    t.observe(false);
    expect(t.observe(true).verdict).toBe("inconclusive");
  });
  it("validates its parameters", () => {
    expect(() => new SequentialPassRateTest({ goodRate: 0.7, badRate: 0.9 })).toThrow(RangeError);
    expect(() => new SequentialPassRateTest({ goodRate: 0.9, badRate: 0.7, falsePassRate: 0.6 })).toThrow(RangeError);
  });
  it("runSequential drives an async trial until a decision", async () => {
    let calls = 0;
    const s = await runSequential(async () => {
      calls++;
      return true;
    }, opts);
    expect(s.verdict).toBe("pass");
    expect(calls).toBe(10);
  });
});

describe("outputDiversity", () => {
  it("counts distinct normalized outputs and the modal share", async () => {
    const d = await outputDiversity(["April 2", "april 2 ", "April 2.", "April 2"]);
    expect(d.distinct).toBe(2);
    expect(d.modalShare).toBe(0.75);
    expect(d.modalOutput).toBe("april 2");
    // byte-identical to the first output: only the 4th
    expect(d.identicalToFirst).toBe(0.5);
  });
  it("reports mean pairwise similarity when given embeddings", async () => {
    const d = await outputDiversity(["same text", "same text"], new LocalEmbeddingProvider());
    expect(d.meanPairwiseSimilarity).toBeCloseTo(1, 10);
  });
  it("normalizes whitespace and case", () => {
    expect(normalizeOutput("  A\n b  ")).toBe("a b");
  });
});

describe("StochasticMockProvider", () => {
  const answers = { c: [{ text: "April 2", weight: 8 }, { text: "april 2", weight: 1 }, { text: "April 3", weight: 1 }] };
  it("is greedy at temperature 0", async () => {
    const p = new StochasticMockProvider(answers);
    for (let i = 0; i < 20; i++) expect((await p.complete({ messages: [], caseId: "c", temperature: 0 })).text).toBe("April 2");
  });
  it("is reproducible with a seed", async () => {
    const p = new StochasticMockProvider(answers);
    const a = await p.complete({ messages: [], caseId: "c", temperature: 1, seed: 7 });
    const b = await p.complete({ messages: [], caseId: "c", temperature: 1, seed: 7 });
    expect(a.text).toBe(b.text);
  });
  it("sharpens with low temperature and flattens with high", () => {
    const draw = (t: number) => {
      const r = mulberry32(1);
      let wrong = 0;
      for (let i = 0; i < 2000; i++) if (sample(answers.c, t, r) === "April 3") wrong++;
      return wrong / 2000;
    };
    expect(draw(0.3)).toBeLessThan(draw(1));
    expect(draw(1)).toBeLessThan(draw(3));
  });
  it("rejects an unknown case and non-positive weights", async () => {
    await expect(new StochasticMockProvider(answers).complete({ messages: [], caseId: "x" })).rejects.toThrow("no answers");
    expect(() => new StochasticMockProvider({ c: [{ text: "a", weight: 0 }] })).toThrow();
  });
});

describe("runRepeated + evaluateRepeated", () => {
  const c: EvalCase = {
    id: "deadline",
    input: [{ role: "user", content: "last day?" }],
    assertions: [exactMatch("April 2"), contains(["April 2"], { caseInsensitive: true })],
  };
  const llm = new StochasticMockProvider({ deadline: [{ text: "April 2", weight: 6 }, { text: "april 2", weight: 3 }, { text: "April 3", weight: 1 }] });

  it("seedFor implements the three strategies", () => {
    expect(seedFor("none", 42, 3)).toBeUndefined();
    expect(seedFor("fixed", 42, 3)).toBe(42);
    expect(seedFor("per-run", 42, 3)).toBe(45);
  });

  it("per-run seeds make the whole batch replayable", async () => {
    const a = await runRepeated({ llm, messages: c.input, runs: 30, temperature: 1, seedStrategy: "per-run", caseId: c.id, concurrency: 4 });
    const b = await runRepeated({ llm, messages: c.input, runs: 30, temperature: 1, seedStrategy: "per-run", caseId: c.id });
    expect(a.map((x) => x.completion?.text)).toEqual(b.map((x) => x.completion?.text));
    expect(a.map((x) => x.seed)).toEqual(Array.from({ length: 30 }, (_, i) => 42 + i));
  });

  it("a fixed seed collapses sampling to one output", async () => {
    const calls = await runRepeated({ llm, messages: c.input, runs: 10, temperature: 1, seedStrategy: "fixed", caseId: c.id });
    expect(new Set(calls.map((x) => x.completion?.text)).size).toBe(1);
  });

  it("separates the flaky assertion from the stable one", async () => {
    const calls = await runRepeated({ llm, messages: c.input, runs: 200, temperature: 1, seedStrategy: "per-run", caseId: c.id });
    const r = await evaluateRepeated(c, calls, { requiredRate: 0.95 });
    expect(r.runs).toBe(200);
    const exact = r.perAssertion["exact-match"];
    const cont = r.perAssertion["contains"];
    // exact fails on "april 2" and "April 3"; contains (case-insensitive) only on "April 3"
    expect(exact.passes).toBeLessThan(cont.passes);
    expect(r.passes).toBe(exact.passes);
    // "April 2" and "april 2" normalize to one output, so 2 distinct; exact match still fails on the case change
    expect(r.diversity.distinct).toBe(2);
    expect(r.verdict.verdict).toBe("fail");
  });

  it("records provider errors as failed runs instead of throwing", async () => {
    const broken = { name: "broken", complete: async () => { throw new Error("429"); } };
    const calls = await runRepeated({ llm: broken, messages: c.input, runs: 3 });
    const r = await evaluateRepeated(c, calls);
    expect(r.passes).toBe(0);
    expect(r.outcomes[0].error).toBe("429");
    expect(r.outcomes[0].failed).toEqual(["error"]);
  });

  it("rejects a non-positive run count", async () => {
    await expect(runRepeated({ llm, messages: c.input, runs: 0 })).rejects.toThrow(RangeError);
  });
});
