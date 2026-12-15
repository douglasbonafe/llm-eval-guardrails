import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { calibrateJudge, loadLabeledVerdicts } from "../../src/calibration/calibrate";
import { parseGEvalReply } from "../../scripts/build-summeval-calibration";

// Real data: SummEval human ratings vs the GPT-4 verdicts published with G-Eval.
// See datasets/calibration/summeval-gpt4/SOURCE.md.
const root = resolve(__dirname, "../..");
const data = (dim: string) => join(root, "datasets/calibration/summeval-gpt4", `${dim}.jsonl`);
const tsx = join(root, "node_modules", ".bin", "tsx");
let dir: string;

function cli(...args: string[]) {
  const r = spawnSync(tsx, ["src/cli.ts", ...args], { cwd: root, env: { ...process.env, FORCE_COLOR: "0" }, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "leg-judge-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("SummEval calibration data", () => {
  it.each(["coherence", "consistency", "relevance"])("%s has 1,600 summaries over 100 articles, 20 judge samples each", (dim) => {
    const items = loadLabeledVerdicts(data(dim));
    expect(items).toHaveLength(1600);
    expect(new Set(items.map((x) => x.group)).size).toBe(100);
    expect(items.every((x) => Array.isArray(x.judge) && x.judge.length === 20)).toBe(true);
    expect(items.every((x) => x.human >= 1 && x.human <= 5)).toBe(true);
  });

  it("parses judge replies the way G-Eval does, keeping only 1-5 integers", () => {
    expect(parseGEvalReply(" 4\n\nExplanation")).toBe(4);
    expect(parseGEvalReply("2.5")).toBeNull();
    expect(parseGEvalReply("\n\nPossible score: 3")).toBeNull();
    expect(parseGEvalReply("7")).toBeNull();
  });
});

describe("GPT-4 as a judge of factual consistency, against three experts", () => {
  const r = calibrateJudge(loadLabeledVerdicts(data("consistency")), {
    humanPassAt: 4,
    scale: [1, 2, 3, 4, 5],
    bootstrapIterations: 100,
  });

  it("agrees with the experts only slightly on the exact 1-5 score", () => {
    expect(r.parseFailures).toBe(7);
    expect(r.ordinal.exactAgreement).toBeCloseTo(0.313, 3);
    expect(r.ordinal.kappa).toBeCloseTo(0.078, 3);
    expect(r.ordinal.quadraticKappa).toBeCloseTo(0.323, 3);
    expect(r.ordinal.spearman).toBeCloseTo(0.467, 3);
  });

  it("is a full point harsher than the experts on average", () => {
    expect(r.ordinal.meanHuman - r.ordinal.meanJudge).toBeGreaterThan(0.95);
  });

  it("disagrees with itself between two samples of the same summary", () => {
    expect(r.selfAgreement!.exactAgreement).toBeCloseTo(0.57, 2);
    expect(r.selfAgreement!.kappa).toBeLessThan(0.45);
  });

  it("gives longer summaries more credit than the experts do", () => {
    expect(r.lengthBias!.spearman).toBeCloseTo(0.23, 2);
    expect(r.lengthBias!.interval.low).toBeGreaterThan(0.1);
  });

  it("a calibrated threshold beats the naive one on the holdout, but still passes 1 in 5 inconsistent summaries", () => {
    expect(r.threshold.chosen).toBe(3);
    expect(r.threshold.naive.holdout.kappa).toBeCloseTo(0.303, 3);
    expect(r.threshold.holdout!.kappa).toBeCloseTo(0.497, 3);
    expect(r.threshold.holdout!.falsePassRate).toBeCloseTo(0.216, 3);
  });
});

describe("calibrate CLI", () => {
  it("exits 1 when the judge is below --min-kappa", () => {
    const res = cli("calibrate", "--labels", data("consistency"), "--human-pass-at", "4", "--min-kappa", "0.6");
    expect(res.code, res.out).toBe(1);
    expect(res.out).toContain("Judge NOT trusted: holdout kappa 0.50 < 0.6");
  });

  it("exits 0 at or above --min-kappa and writes the JSON report and markdown summary", () => {
    const report = join(dir, "r.json");
    const summary = join(dir, "s.md");
    const res = cli("calibrate", "--labels", data("consistency"), "--human-pass-at", "4", "--min-kappa", "0.4",
      "--report", report, "--summary", summary);
    expect(res.code, res.out).toBe(0);
    expect(JSON.parse(readFileSync(report, "utf8")).items).toBe(1600);
    expect(readFileSync(summary, "utf8")).toContain("| Calibrated (max kappa) | 3.00 | 0.50 |");
  });

  it("supports a false-pass budget and averaging judge samples", () => {
    const res = cli("calibrate", "--labels", data("consistency"), "--human-pass-at", "4", "--max-false-pass", "0.1", "--samples", "5");
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("judge score = mean of 5 samples");
    expect(res.out).toContain("Calibrated (false pass <= 10.0%)");
  });

  it("exits 2 on a bad number", () => {
    const res = cli("calibrate", "--labels", data("consistency"), "--human-pass-at", "high");
    expect(res.code, res.out).toBe(2);
    expect(res.out).toContain("--human-pass-at must be a number");
  });
});
