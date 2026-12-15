import type { BinaryMetrics, CalibrationReport } from "./calibrate";
import { describeKappa } from "./stats";

const f2 = (v: number) => (Number.isNaN(v) ? "n/a" : v.toFixed(2));
const pct = (v: number) => (Number.isNaN(v) ? "n/a" : `${(v * 100).toFixed(1)}%`);

function binaryRow(label: string, t: number | string, m: BinaryMetrics): string {
  return `| ${label} | ${t} | ${f2(m.kappa)} | ${pct(m.accuracy)} | ${pct(m.falsePassRate)} (${m.falsePass}) | ${pct(m.falseFailRate)} (${m.falseFail}) |`;
}

/** Markdown summary of a calibration run, for a PR comment or $GITHUB_STEP_SUMMARY. */
export function renderCalibrationMarkdown(r: CalibrationReport, title = "Judge calibration"): string {
  const agg = r.aggregation.kind === "first" ? "first sample" : `mean of ${r.aggregation.samples} samples`;
  const o = r.ordinal;
  const lines = [
    `### ${title}`,
    "",
    `${r.items} items, judge score = ${agg}, ${r.parseFailures} unparseable. Human pass = score >= ${r.humanPassAt} (${pct(r.humanPassRate)} of items).`,
    "",
    "| Ordinal agreement | Value |",
    "|---|---|",
    `| Exact agreement | ${pct(o.exactAgreement)} |`,
    `| Cohen's kappa | ${f2(o.kappa)} (${describeKappa(o.kappa)}) |`,
    `| Quadratic-weighted kappa | ${f2(o.quadraticKappa)} |`,
    `| Spearman | ${f2(o.spearman)} [${f2(o.spearmanInterval.low)}, ${f2(o.spearmanInterval.high)}] |`,
    `| Mean score, human vs judge | ${f2(o.meanHuman)} vs ${f2(o.meanJudge)} |`,
  ];
  if (r.selfAgreement) {
    lines.push(`| Judge vs itself (2 samples), kappa | ${f2(r.selfAgreement.kappa)} (exact ${pct(r.selfAgreement.exactAgreement)}) |`);
  }
  if (r.lengthBias) {
    lines.push(
      `| Length vs judge error, Spearman | ${f2(r.lengthBias.spearman)} [${f2(r.lengthBias.interval.low)}, ${f2(r.lengthBias.interval.high)}] |`,
    );
  }
  const t = r.threshold;
  lines.push(
    "",
    "| Pass/fail on the holdout | Judge threshold | Kappa | Accuracy | False pass | False fail |",
    "|---|---|---|---|---|---|",
    binaryRow("Naive (same cut as humans)", t.naive.threshold, t.naive.holdout),
  );
  if (t.holdout && t.chosen !== null) {
    const obj = t.objective.kind === "max-kappa" ? "max kappa" : `false pass <= ${pct(t.objective.limit)}`;
    lines.push(binaryRow(`Calibrated (${obj})`, f2(t.chosen), t.holdout));
    if (t.holdoutKappaInterval) {
      lines.push("", `Holdout kappa 95% interval: [${f2(t.holdoutKappaInterval.low)}, ${f2(t.holdoutKappaInterval.high)}].`);
    }
  } else {
    lines.push("", "No threshold met the objective on the calibration split.");
  }
  if (r.worstMisses.length) {
    lines.push("", "Worst misses (judge passed, humans scored lowest):", "");
    for (const m of r.worstMisses) lines.push(`- \`${m.id}\`: human ${f2(m.human)}, judge ${f2(m.judge)}`);
  }
  lines.push("", `**Verdict:** ${r.verdict}.`, "");
  return lines.join("\n");
}
