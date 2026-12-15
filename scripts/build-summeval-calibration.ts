/**
 * Rebuilds datasets/calibration/summeval-gpt4/*.jsonl from the published G-Eval results.
 *
 *   git clone https://github.com/nlpyang/geval /tmp/geval
 *   git -C /tmp/geval checkout 6f84404ce4503d2ba0cde0293c5d402ecf2976a8
 *   npx tsx scripts/build-summeval-calibration.ts /tmp/geval
 *
 * Input: results/gpt4_<dim>_detailed.json from G-Eval (Liu et al., 2023). Each of the
 * 1,600 SummEval summaries (100 CNN/DailyMail articles x 16 systems) carries the mean
 * of three expert ratings and 20 GPT-4 replies sampled by the G-Eval authors.
 * Output: one line per summary with the human score, the 20 parsed judge scores and
 * the summary length. No article or summary text is copied.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIMENSIONS = [
  { name: "coherence", file: "gpt4_coh_detailed.json" },
  { name: "consistency", file: "gpt4_con_detailed.json" },
  { name: "relevance", file: "gpt4_rel_detailed.json" },
  // Fluency is left out: G-Eval prompts GPT-4 on a 1-3 scale while humans rated 1-5.
] as const;

interface Row {
  doc_id: string;
  system_id: string;
  system_output: string;
  scores: Record<string, number>;
  all_responses: string[];
}

/** Same leading-number rule as G-Eval's meta_eval_summeval.py, but only 1-5 integers count. */
export function parseGEvalReply(reply: string): number | null {
  const m = /^ ?([\d.]+)/.exec(reply);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
}

function main() {
  const src = process.argv[2];
  if (!src) throw new Error("Usage: tsx scripts/build-summeval-calibration.ts <path to a clone of nlpyang/geval>");
  const outDir = join("datasets", "calibration", "summeval-gpt4");
  mkdirSync(outDir, { recursive: true });
  const hashes: string[] = [];
  for (const dim of DIMENSIONS) {
    const raw = readFileSync(join(src, "results", dim.file));
    hashes.push(`${createHash("sha256").update(raw).digest("hex")}  results/${dim.file}`);
    const rows = JSON.parse(raw.toString("utf8")) as Row[];
    const lines = rows.map((r) =>
      JSON.stringify({
        id: `${r.doc_id}#${r.system_id}`,
        group: r.doc_id,
        human: Math.round(r.scores[dim.name] * 10000) / 10000,
        judge: r.all_responses.map(parseGEvalReply),
        length: r.system_output.trim().split(/\s+/).length,
      }),
    );
    writeFileSync(join(outDir, `${dim.name}.jsonl`), lines.join("\n") + "\n", "utf8");
    console.log(`${dim.name}: ${lines.length} items`);
  }
  console.log("\nUpstream sha256:\n" + hashes.join("\n"));
}

if (process.argv[1]?.endsWith("build-summeval-calibration.ts")) main();
