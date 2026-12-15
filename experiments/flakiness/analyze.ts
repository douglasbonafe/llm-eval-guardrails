/**
 * Grade a recording from run-live.ts and print what repeated runs reveal.
 *   npx tsx experiments/flakiness/analyze.ts experiments/flakiness/results/<label>.json [--required 0.9] [--out file.md]
 *
 * For every (case, temperature, seed strategy) cell it reports:
 *  - distinct outputs and the share identical to run #1 (what a snapshot test sees)
 *  - pass rate of the case's own assertions with a 95% Wilson interval
 *  - the three-way verdict against the required rate
 *  - whether a single-run CI check on that cell would have been flaky (0 < passes < runs)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadDataset } from "../../src/dataset/loader";
import { LocalEmbeddingProvider } from "../../src/providers/embeddings/local";
import { evaluateRepeated, type RepeatedCall } from "../../src/stochastic/repeat";

interface Recording {
  label: string;
  provider: string;
  model: string;
  runs: number;
  startedAt: string;
  cells: Array<{
    caseId: string;
    temperature: number | null;
    seedStrategy: string;
    calls: Array<{ index: number; seed: number | null; text: string | null; model: string | null; error: string | null; durationMs: number; usage: { completionTokens?: number } | null }>;
  }>;
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--required" && args[args.indexOf(a) - 1] !== "--out");
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
if (!file) {
  console.error("usage: analyze.ts <recording.json> [--required 0.9] [--out file.md]");
  process.exit(2);
}
const required = Number(arg("required", "0.9"));
const out = arg("out", "");

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

async function main() {
  const rec = JSON.parse(readFileSync(file!, "utf8")) as Recording;
  const cases = new Map(loadDataset("datasets").map((c) => [c.id, c]));
  const embeddings = new LocalEmbeddingProvider();

  const rows: string[] = [];
  let cellsTotal = 0;
  let flakySingleRun = 0;
  let snapshotUnstable = 0;
  const byConfig = new Map<string, { passes: number; runs: number; distinct: number; cells: number }>();

  for (const cell of rec.cells) {
    const c = cases.get(cell.caseId);
    if (!c) throw new Error(`recording has unknown case ${cell.caseId}`);
    const calls: RepeatedCall[] = cell.calls.map((x) => ({
      index: x.index,
      seed: x.seed ?? undefined,
      completion: x.text === null ? undefined : { text: x.text, model: x.model ?? rec.model },
      error: x.error ?? undefined,
      durationMs: x.durationMs,
    }));
    const r = await evaluateRepeated(c, calls, { embeddings, requiredRate: required });
    cellsTotal++;
    const flaky = r.passes > 0 && r.passes < r.runs;
    if (flaky) flakySingleRun++;
    if (r.diversity.identicalToFirst < 1) snapshotUnstable++;
    const key = `T=${cell.temperature ?? "default"} seed=${cell.seedStrategy}`;
    const agg = byConfig.get(key) ?? { passes: 0, runs: 0, distinct: 0, cells: 0 };
    agg.passes += r.passes;
    agg.runs += r.runs;
    agg.distinct += r.diversity.distinct;
    agg.cells++;
    byConfig.set(key, agg);
    const failing = Object.entries(r.perAssertion)
      .filter(([, v]) => v.passes < v.runs)
      .map(([k, v]) => `${k} ${v.passes}/${v.runs}`)
      .join(", ");
    rows.push(
      `| ${cell.caseId} | ${cell.temperature ?? "default"} | ${cell.seedStrategy} | ${r.diversity.distinct} | ${pct(r.diversity.identicalToFirst)} | ${r.passes}/${r.runs} | [${pct(r.verdict.interval.lower)}, ${pct(r.verdict.interval.upper)}] | ${r.verdict.verdict} | ${flaky ? "yes" : "no"} | ${failing || "-"} |`,
    );
  }

  const lines: string[] = [];
  lines.push(`# Flakiness on a real model: ${rec.model}`);
  lines.push("");
  lines.push(`Recording \`${rec.label}\` (${rec.provider}, started ${rec.startedAt}), ${rec.runs} runs per cell. Verdict bar: ${pct(required)} true pass rate, 95% Wilson interval.`);
  lines.push("");
  lines.push(`- Cells: ${cellsTotal}. Cells where a single-run CI check would be flaky (some runs pass, some fail): ${flakySingleRun}.`);
  lines.push(`- Cells where a snapshot test (byte-equal to run #1) would fail at least once: ${snapshotUnstable}.`);
  lines.push("");
  lines.push(`## By sampling configuration`);
  lines.push("");
  lines.push(`| Config | Pass rate (all cases) | Mean distinct outputs per cell |`);
  lines.push(`|---|---:|---:|`);
  for (const [k, v] of byConfig) lines.push(`| ${k} | ${v.passes}/${v.runs} (${pct(v.passes / v.runs)}) | ${(v.distinct / v.cells).toFixed(1)} |`);
  lines.push("");
  lines.push(`## Per cell`);
  lines.push("");
  lines.push(`| Case | T | Seed | Distinct | Same as run 1 | Passed | 95% CI | Verdict | Single-run flaky | Failing checks |`);
  lines.push(`|---|---|---|---:|---:|---:|---|---|---|---|`);
  lines.push(...rows);
  const md = lines.join("\n") + "\n";
  process.stdout.write(md);
  if (out) writeFileSync(out, md, "utf8");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
