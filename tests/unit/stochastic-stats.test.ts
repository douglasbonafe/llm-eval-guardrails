import { describe, it, expect } from "vitest";
import {
  binomialCdf,
  clopperPearsonInterval,
  normalQuantile,
  runsForMargin,
  runsForZeroFailures,
  runsToDetectDrop,
  statisticalVerdict,
  suiteGreenProbability,
  wilsonInterval,
  zForConfidence,
} from "../../src/stochastic/stats";

// Reference values computed with scipy 1.x / statsmodels (proportion_confint with
// method="wilson" and method="beta"), pinned here to 1e-6.
describe("normalQuantile", () => {
  it("matches scipy.stats.norm.ppf", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959963984540054, 8);
    expect(normalQuantile(0.995)).toBeCloseTo(2.5758293035489004, 8);
    expect(normalQuantile(0.01)).toBeCloseTo(-2.3263478740408408, 8);
    expect(normalQuantile(0.5)).toBeCloseTo(0, 12);
  });
  it("rejects p outside (0, 1)", () => {
    expect(() => normalQuantile(0)).toThrow(RangeError);
    expect(() => normalQuantile(1)).toThrow(RangeError);
  });
  it("zForConfidence(0.95) is the two-sided 1.96", () => {
    expect(zForConfidence(0.95)).toBeCloseTo(1.959963984540054, 8);
  });
});

describe("wilsonInterval", () => {
  const cases: Array<[number, number, number, number]> = [
    [9, 10, 0.5958499732047614, 0.982123786904927],
    [10, 10, 0.7224672001371106, 1],
    [0, 10, 0, 0.27753279986288926],
    [28, 30, 0.7867654163738307, 0.9815229762087296],
    [47, 50, 0.8378290831116182, 0.979385029651026],
  ];
  it.each(cases)("%i/%i matches statsmodels", (k, n, lo, hi) => {
    const ci = wilsonInterval(k, n);
    expect(ci.lower).toBeCloseTo(lo, 6);
    expect(ci.upper).toBeCloseTo(hi, 6);
    expect(ci.rate).toBe(k / n);
  });
  it("10/10 does not prove a 100% pass rate", () => {
    expect(wilsonInterval(10, 10).lower).toBeLessThan(0.73);
  });
  it("validates counts", () => {
    expect(() => wilsonInterval(11, 10)).toThrow(RangeError);
    expect(() => wilsonInterval(1, 0)).toThrow(RangeError);
    expect(() => wilsonInterval(1.5, 10)).toThrow(RangeError);
  });
});

describe("clopperPearsonInterval", () => {
  const cases: Array<[number, number, number, number]> = [
    [9, 10, 0.5549838829718047, 0.9974714214555382],
    [10, 10, 0.6915028921812392, 1],
    [0, 10, 0, 0.30849710781876083],
    [19, 20, 0.7512672372279722, 0.9987349105020502],
  ];
  it.each(cases)("%i/%i matches statsmodels beta method", (k, n, lo, hi) => {
    const ci = clopperPearsonInterval(k, n);
    expect(ci.lower).toBeCloseTo(lo, 6);
    expect(ci.upper).toBeCloseTo(hi, 6);
  });
  it("is wider than Wilson", () => {
    const w = wilsonInterval(28, 30);
    const cp = clopperPearsonInterval(28, 30);
    expect(cp.lower).toBeLessThan(w.lower);
    expect(cp.upper).toBeGreaterThan(w.upper);
  });
});

describe("binomialCdf", () => {
  it("matches scipy.stats.binom.cdf(3, 10, 0.3)", () => {
    expect(binomialCdf(3, 10, 0.3)).toBeCloseTo(0.6496107184, 9);
  });
  it("handles the edges", () => {
    expect(binomialCdf(-1, 10, 0.5)).toBe(0);
    expect(binomialCdf(10, 10, 0.5)).toBe(1);
  });
});

describe("planning numbers", () => {
  it("zero-failure runs: 59 clean runs bound failures below 5%, 299 below 1% (95%)", () => {
    expect(runsForZeroFailures(0.05)).toBe(59);
    expect(runsForZeroFailures(0.01)).toBe(299);
  });
  it("runsForMargin: ±10 points around 90% needs 35 runs", () => {
    // 1.96^2 * 0.9 * 0.1 / 0.01 = 34.57 -> 35
    expect(runsForMargin(0.9, 0.1)).toBe(35);
  });
  it("runsToDetectDrop: 95% -> 80% at alpha 0.05, power 0.8", () => {
    // ((1.6449*sqrt(.0475) + 0.8416*sqrt(.16)) / .15)^2 = 21.48 -> 22 (checked with scipy)
    expect(runsToDetectDrop(0.95, 0.8)).toBe(22);
    expect(() => runsToDetectDrop(0.8, 0.9)).toThrow(RangeError);
  });
  it("a suite of 10 cases at 95% each is fully green only 59.9% of the time", () => {
    expect(suiteGreenProbability(0.95, 10)).toBeCloseTo(0.5987369392, 9);
  });
});

describe("statisticalVerdict", () => {
  it("passes only when the whole interval clears the bar", () => {
    expect(statisticalVerdict(50, 50, 0.9).verdict).toBe("pass"); // lower 0.929
    expect(statisticalVerdict(10, 10, 0.9).verdict).toBe("inconclusive"); // lower 0.722
  });
  it("fails when the whole interval is under the bar", () => {
    expect(statisticalVerdict(5, 20, 0.9).verdict).toBe("fail");
  });
  it("calls a straddling result inconclusive and says why", () => {
    const v = statisticalVerdict(28, 30, 0.9);
    expect(v.verdict).toBe("inconclusive");
    expect(v.reason).toContain("28/30 passed");
    expect(v.reason).toContain("more runs needed");
  });
  it("can use Clopper-Pearson", () => {
    expect(statisticalVerdict(10, 10, 0.7, { method: "clopper-pearson" }).interval.method).toBe("clopper-pearson");
  });
});
