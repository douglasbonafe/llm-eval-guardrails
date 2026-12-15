import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aggregateJudge,
  binaryMetrics,
  calibrateJudge,
  chooseThreshold,
  loadLabeledVerdicts,
  splitByGroup,
  sweepThresholds,
  type LabeledVerdictT,
} from "../../src/calibration/calibrate";
import { renderCalibrationMarkdown } from "../../src/calibration/report";

const scale = [1, 2, 3, 4, 5];

/** 200 items over 50 groups; human scores cycle through 1..5. */
function synthetic(judgeOf: (human: number, i: number) => number | (number | null)[]): LabeledVerdictT[] {
  return Array.from({ length: 200 }, (_, i) => {
    const human = (i % 5) + 1;
    return { id: `item-${i}`, group: `g-${i % 50}`, human, judge: judgeOf(human, i), length: 20 + i };
  });
}

describe("aggregateJudge", () => {
  it("takes the first sample, or the mean of the first k parsed samples", () => {
    expect(aggregateJudge(4, { kind: "first" })).toBe(4);
    expect(aggregateJudge([2, 4, 5], { kind: "first" })).toBe(2);
    expect(aggregateJudge([2, null, 4, 5], { kind: "mean", samples: 3 })).toBe(3);
  });
  it("returns null when nothing usable was parsed", () => {
    expect(aggregateJudge([null, 4], { kind: "first" })).toBeNull();
    expect(aggregateJudge([null, null, 5], { kind: "mean", samples: 2 })).toBeNull();
  });
});

describe("binary metrics", () => {
  it("separates the dangerous error (false pass) from the expensive one (false fail)", () => {
    const judge = [true, true, true, false, false, false];
    const human = [true, false, false, true, false, false];
    const m = binaryMetrics(judge, human);
    expect([m.truePass, m.falsePass, m.falseFail, m.trueFail]).toEqual([1, 2, 1, 2]);
    expect(m.falsePassRate).toBeCloseTo(2 / 4);
    expect(m.falseFailRate).toBeCloseTo(1 / 2);
    expect(m.accuracy).toBeCloseTo(3 / 6);
  });

  it("a judge that always passes looks accurate on a skewed set but has kappa 0", () => {
    const human = Array.from({ length: 100 }, (_, i) => i < 90);
    const m = binaryMetrics(human.map(() => true), human);
    expect(m.accuracy).toBe(0.9);
    expect(m.kappa).toBe(0);
    expect(m.falsePassRate).toBe(1);
  });
});

describe("threshold selection", () => {
  it("an unparseable verdict never passes, at any threshold", () => {
    const rows = sweepThresholds([null, 1, 5], [true, false, true]);
    expect(rows.map((r) => r.threshold)).toEqual([1, 5]);
    for (const r of rows) expect(r.metrics.falseFail).toBeGreaterThanOrEqual(1);
  });

  it("max-false-pass picks the most permissive threshold under the limit", () => {
    const scores = [1, 2, 3, 4, 5, 3, 4, 5];
    const human = [false, false, false, true, true, true, true, true];
    const rows = sweepThresholds(scores, human);
    expect(chooseThreshold(rows, { kind: "max-false-pass", limit: 0 })?.threshold).toBe(4);
    expect(chooseThreshold(rows, { kind: "max-false-pass", limit: 0.5 })?.threshold).toBe(3);
    expect(chooseThreshold(rows, { kind: "max-kappa" })?.threshold).toBe(4);
  });

  it("returns undefined when no threshold meets the limit", () => {
    const rows = sweepThresholds([5, 5], [false, false]);
    expect(chooseThreshold(rows, { kind: "max-false-pass", limit: 0.1 })).toBeUndefined();
  });
});

describe("splitByGroup", () => {
  const items = synthetic((h) => h);
  it("never puts one group on both sides, and is deterministic for a seed", () => {
    const s = splitByGroup(items, 0.5, 11);
    const left = new Set(s.calibration.map((x) => x.group));
    expect(s.holdout.every((x) => !left.has(x.group))).toBe(true);
    expect(s.calibration.length + s.holdout.length).toBe(items.length);
    expect(splitByGroup(items, 0.5, 11)).toEqual(s);
    expect(splitByGroup(items, 0.5, 12)).not.toEqual(s);
  });
});

describe("calibrateJudge", () => {
  it("a judge identical to the humans scores kappa 1 everywhere", () => {
    const r = calibrateJudge(synthetic((h) => h), { humanPassAt: 4, scale });
    expect(r.ordinal.kappa).toBe(1);
    expect(r.ordinal.spearman).toBeCloseTo(1, 12);
    expect(r.threshold.chosen).toBe(4);
    expect(r.threshold.holdout?.kappa).toBe(1);
    expect(r.worstMisses).toEqual([]);
  });

  it("a judge that is one point harsher: the naive cut fails it, calibration recovers it", () => {
    const r = calibrateJudge(synthetic((h) => Math.max(1, h - 1)), { humanPassAt: 4, scale });
    expect(r.ordinal.meanJudge).toBeLessThan(r.ordinal.meanHuman);
    expect(r.ordinal.spearman).toBeGreaterThan(0.9); // ranks are nearly right...
    expect(r.threshold.naive.holdout.falseFailRate).toBeGreaterThan(0.3); // ...but the cut is wrong
    expect(r.threshold.chosen).toBe(3);
    expect(r.threshold.holdout?.kappa).toBe(1);
  });

  it("counts unparseable verdicts and fails them instead of dropping them", () => {
    const r = calibrateJudge(synthetic((h, i) => (i % 10 === 3 ? [null] : [h])), { humanPassAt: 4, scale });
    expect(r.parseFailures).toBe(20);
    expect(r.ordinal.n).toBe(180);
    expect(r.threshold.holdout!.falseFail).toBeGreaterThan(0);
  });

  it("reports self-agreement when there are two samples per item", () => {
    const r = calibrateJudge(synthetic((h, i) => [h, i % 4 === 0 ? (h === 5 ? 4 : h + 1) : h]), { humanPassAt: 4, scale });
    expect(r.selfAgreement?.n).toBe(200);
    expect(r.selfAgreement?.exactAgreement).toBeCloseTo(0.75);
    expect(r.selfAgreement!.kappa).toBeLessThan(1);
  });

  it("detects a judge that rewards length", () => {
    // Judge error grows with length: long outputs get up to +2 they did not earn.
    const r = calibrateJudge(synthetic((h, i) => Math.min(5, h + Math.floor(i / 80))), { humanPassAt: 4, scale });
    expect(r.lengthBias!.spearman).toBeGreaterThan(0.5);
    expect(r.lengthBias!.interval.low).toBeGreaterThan(0);
  });

  it("lists the worst misses: judge passed, humans scored lowest", () => {
    const r = calibrateJudge(synthetic((h, i) => (i === 5 ? 5 : h)), { humanPassAt: 4, scale });
    expect(r.worstMisses[0]).toEqual({ id: "item-5", human: 1, judge: 5 });
  });

  it("renders a markdown summary with the verdict", () => {
    const md = renderCalibrationMarkdown(calibrateJudge(synthetic((h) => h), { humanPassAt: 4, scale }), "t");
    expect(md).toContain("### t");
    expect(md).toContain("| Cohen's kappa | 1.00 (almost perfect) |");
    expect(md).toContain("**Verdict:** holdout kappa 1.00 (almost perfect).");
  });
});

describe("loadLabeledVerdicts", () => {
  const dir = mkdtempSync(join(tmpdir(), "leg-calib-"));
  const write = (name: string, body: string) => {
    const p = join(dir, name);
    writeFileSync(p, body, "utf8");
    return p;
  };
  it("reads one verdict per line", () => {
    const p = write("ok.jsonl", '{"id":"a","human":4,"judge":5}\n\n{"id":"b","human":2,"judge":[1,null,2]}\n');
    expect(loadLabeledVerdicts(p)).toHaveLength(2);
  });
  it.each([
    ["bad.jsonl", '{"id":"a","human":4}\n', /bad.jsonl:1: judge/],
    ["json.jsonl", '{"id":"a",\n', /json.jsonl:1: invalid JSON/],
    ["dup.jsonl", '{"id":"a","human":4,"judge":4}\n{"id":"a","human":3,"judge":3}\n', /dup.jsonl:2: duplicate id "a"/],
    ["empty.jsonl", "\n", /no labeled verdicts/],
  ])("rejects %s with file:line", (name, body, err) => {
    expect(() => loadLabeledVerdicts(write(name, body))).toThrow(err);
  });
});
