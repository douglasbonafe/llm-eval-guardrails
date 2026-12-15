/**
 * Monte Carlo: how do common CI policies behave when a case is stochastic?
 *   npx tsx experiments/flakiness/simulate.ts [--trials 20000] [--seed 2026] [--out file.md]
 *
 * No model involved. Each "run" is a Bernoulli draw with a known true pass rate,
 * so this measures the decision procedures themselves: how often each one goes
 * green for a healthy case and for a degraded one, and how many runs it costs.
 */
import { writeFileSync } from "node:fs";
import { mulberry32 } from "../../src/providers/llm/stochastic-mock";
import { SequentialPassRateTest } from "../../src/stochastic/sequential";
import { statisticalVerdict, suiteGreenProbability } from "../../src/stochastic/stats";

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const TRIALS = Number(arg("trials", "20000"));
const SEED = Number(arg("seed", "2026"));
const OUT = arg("out", "");

const rand = mulberry32(SEED);
const draw = (p: number) => rand() < p;

interface Policy {
  name: string;
  /** Returns [green?, runs used]. Inconclusive counts as not green (the build waits or reruns). */
  decide: (p: number) => [boolean, number];
}

const fixedN = (n: number, bar: number) => (p: number): [boolean, number] => {
  let k = 0;
  for (let i = 0; i < n; i++) if (draw(p)) k++;
  return [statisticalVerdict(k, n, bar).verdict === "pass", n];
};

const policies: Policy[] = [
  { name: "1 run", decide: (p) => [draw(p), 1] },
  {
    name: "1 run + 2 retries on red",
    decide: (p) => {
      for (let i = 1; i <= 3; i++) if (draw(p)) return [true, i];
      return [false, 3];
    },
  },
  { name: "best 4 of 5", decide: (p) => { let k = 0; for (let i = 0; i < 5; i++) if (draw(p)) k++; return [k >= 4, 5]; } },
  { name: "30 runs, Wilson lower bound >= 80%", decide: fixedN(30, 0.8) },
  { name: "100 runs, Wilson lower bound >= 85%", decide: fixedN(100, 0.85) },
  {
    name: "SPRT 95% vs 80%, alpha=beta=5%, cap 150",
    decide: (p) => {
      const t = new SequentialPassRateTest({ goodRate: 0.95, badRate: 0.8, maxRuns: 150 });
      let s = t.state();
      while (s.verdict === "continue") s = t.observe(draw(p));
      return [s.verdict === "pass", s.runs];
    },
  },
];

const rates = [0.99, 0.95, 0.9, 0.8, 0.7];
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

const lines: string[] = [];
lines.push(`# Flakiness simulation`);
lines.push("");
lines.push(`${TRIALS} simulated builds per cell, PRNG seed ${SEED}. Each run passes with the true rate in the column header.`);
lines.push(`"Green" = the policy lets the build through. Healthy cases are the 99% and 95% columns; 80% and 70% are regressions the gate should stop.`);
lines.push("");
lines.push(`## Share of builds that go green`);
lines.push("");
lines.push(`| Policy | ${rates.map((r) => `true ${pct(r)}`).join(" | ")} | mean runs at 95% | mean runs at 70% |`);
lines.push(`|---|${rates.map(() => "---:").join("|")}|---:|---:|`);
for (const pol of policies) {
  const cells: string[] = [];
  let runsAt95 = 0;
  let runsAt70 = 0;
  for (const r of rates) {
    let green = 0;
    let runs = 0;
    for (let t = 0; t < TRIALS; t++) {
      const [g, n] = pol.decide(r);
      if (g) green++;
      runs += n;
    }
    cells.push(pct(green / TRIALS));
    if (r === 0.95) runsAt95 = runs / TRIALS;
    if (r === 0.7) runsAt70 = runs / TRIALS;
  }
  lines.push(`| ${pol.name} | ${cells.join(" | ")} | ${runsAt95.toFixed(1)} | ${runsAt70.toFixed(1)} |`);
}
lines.push("");
lines.push(`## A suite of single-run cases (closed form, no simulation)`);
lines.push("");
lines.push(`Chance a build with N independent cases is fully green when every case passes with the same rate.`);
lines.push("");
const sizes = [10, 20, 50];
lines.push(`| Per-case pass rate | ${sizes.map((n) => `${n} cases`).join(" | ")} |`);
lines.push(`|---|${sizes.map(() => "---:").join("|")}|`);
for (const r of [0.999, 0.99, 0.98, 0.95]) {
  lines.push(`| ${pct(r)} | ${sizes.map((n) => pct(suiteGreenProbability(r, n))).join(" | ")} |`);
}
const md = lines.join("\n") + "\n";
process.stdout.write(md);
if (OUT) writeFileSync(OUT, md, "utf8");
