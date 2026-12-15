import { describe, it, expect } from "vitest";
import {
  averageRanks,
  bootstrapInterval,
  cohenKappa,
  confusionMatrix,
  describeKappa,
  exactAgreement,
  kappaFromMatrix,
  seededRandom,
  spearman,
} from "../../src/calibration/stats";

describe("Cohen's kappa", () => {
  it("matches the textbook 2x2 example (20/5/10/15 gives 0.40)", () => {
    expect(kappaFromMatrix([[20, 5], [10, 15]])).toBeCloseTo(0.4, 10);
  });

  // Reference values from scikit-learn 1.x cohen_kappa_score on the same arrays.
  const a = [1, 2, 3, 4, 5, 3, 2, 4, 5, 1, 2, 3];
  const b = [1, 3, 3, 5, 4, 2, 2, 4, 5, 2, 2, 1];
  const scale = [1, 2, 3, 4, 5];
  it("matches scikit-learn for unweighted, linear and quadratic weights", () => {
    expect(cohenKappa(a, b, scale)).toBeCloseTo(0.368421052631579, 10);
    expect(cohenKappa(a, b, scale, "linear")).toBeCloseTo(0.6111111111111112, 10);
    expect(cohenKappa(a, b, scale, "quadratic")).toBeCloseTo(0.7890625, 10);
  });

  it("is 1 for perfect agreement and symmetric in the raters", () => {
    expect(cohenKappa(a, a, scale)).toBe(1);
    expect(cohenKappa(a, b, scale, "quadratic")).toBeCloseTo(cohenKappa(b, a, scale, "quadratic"), 12);
  });

  it("is 0 when agreement is exactly what chance predicts", () => {
    // Rater A says yes half the time, independently of rater B.
    expect(kappaFromMatrix([[10, 10], [10, 10]])).toBe(0);
  });

  it("is negative when raters systematically disagree", () => {
    expect(cohenKappa([1, 2, 1, 2], [2, 1, 2, 1], [1, 2])).toBe(-1);
  });

  it("is NaN, not 1, when both raters used one identical category", () => {
    expect(cohenKappa([5, 5, 5], [5, 5, 5], [1, 2, 3, 4, 5])).toBeNaN();
    expect(describeKappa(NaN)).toBe("undefined");
  });

  it("rejects values outside the categories and unequal lengths", () => {
    expect(() => confusionMatrix([1, 6], [1, 2], [1, 2, 3])).toThrow(/outside the categories/);
    expect(() => confusionMatrix([1], [1, 2], [1, 2])).toThrow(/differ in length/);
  });
});

describe("rank statistics", () => {
  it("gives tied values their average rank", () => {
    expect(averageRanks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
  });

  it("matches scipy.stats.spearmanr with ties", () => {
    expect(spearman([1, 2, 2, 3, 4, 4, 4, 5], [2, 1, 3, 3, 5, 4, 4, 4])).toBeCloseTo(0.8417721518987343, 10);
  });

  it("is NaN for a constant series", () => {
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNaN();
  });

  it("exact agreement counts identical pairs", () => {
    expect(exactAgreement([1, 2, 3, 4], [1, 2, 0, 0])).toBe(0.5);
  });
});

describe("bootstrap", () => {
  it("the seeded generator is deterministic and in [0, 1)", () => {
    const r1 = seededRandom(42);
    const r2 = seededRandom(42);
    const xs = Array.from({ length: 1000 }, () => r1());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => r2()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
  });

  it("gives the same interval for the same seed, around the point estimate", () => {
    const x = Array.from({ length: 200 }, (_, i) => i % 7);
    const mean = (ix: number[]) => ix.reduce((s, i) => s + x[i], 0) / ix.length;
    const i1 = bootstrapInterval(x.length, mean, { seed: 3, iterations: 300 });
    const i2 = bootstrapInterval(x.length, mean, { seed: 3, iterations: 300 });
    expect(i1).toEqual(i2);
    const point = mean(x.map((_, i) => i));
    expect(i1.low).toBeLessThanOrEqual(point);
    expect(i1.high).toBeGreaterThanOrEqual(point);
  });

  it("resampling whole clusters widens the interval when items in a cluster are correlated", () => {
    // 20 clusters of 10 identical values: really only 20 independent observations.
    const x = Array.from({ length: 200 }, (_, i) => Math.floor(i / 10) % 2);
    const clusters = x.map((_, i) => `c${Math.floor(i / 10)}`);
    const mean = (ix: number[]) => ix.reduce((s, i) => s + x[i], 0) / ix.length;
    const naive = bootstrapInterval(x.length, mean, { seed: 1, iterations: 500 });
    const clustered = bootstrapInterval(x.length, mean, { seed: 1, iterations: 500, clusters });
    expect(clustered.high - clustered.low).toBeGreaterThan(2 * (naive.high - naive.low));
  });
});

describe("describeKappa", () => {
  it.each([
    [-0.1, "worse than chance"],
    [0.1, "slight"],
    [0.3, "fair"],
    [0.5, "moderate"],
    [0.7, "substantial"],
    [0.9, "almost perfect"],
  ])("%s is %s", (k, label) => {
    expect(describeKappa(k)).toBe(label);
  });
});
