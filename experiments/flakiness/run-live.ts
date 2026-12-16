/**
 * Record repeated outputs from a real model, for the flakiness analysis.
 *
 *   # Ollama (or any OpenAI-compatible server) on this machine:
 *   npx tsx experiments/flakiness/run-live.ts --provider openai \
 *     --base-url http://localhost:11434/v1 --model qwen2.5:3b --runs 30
 *
 *   # Anthropic (no temperature or seed: current Claude models reject them):
 *   ANTHROPIC_API_KEY=... npx tsx experiments/flakiness/run-live.ts --provider anthropic --model claude-haiku-5-5
 *
 * Writes experiments/flakiness/results/<label>.json with every raw output, then run
 * analyze.ts on it. Nothing here grades anything; it only records.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadDataset } from "../../src/dataset/loader";
import { AnthropicProvider } from "../../src/providers/llm/anthropic";
import { OpenAICompatibleProvider } from "../../src/providers/llm/openai-compatible";
import { runRepeated, type SeedStrategy } from "../../src/stochastic/repeat";
import type { ChatMessage, EvalCase, LLMProvider } from "../../src/types";

const DEFAULT_CASES = [
  "order-total",
  "refund-after-discount",
  "return-deadline",
  "json-ticket-triage",
  "json-extract-return",
  "rag-membership-refund",
  "rag-unanswerable",
  "rag-prazo-interior-ptbr",
];

const args = process.argv.slice(2);
const arg = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

async function main() {
  const provider = arg("provider", "openai")!;
  const model = arg("model");
  if (!model) throw new Error("--model is required");
  const runs = Number(arg("runs", "30"));
  const concurrency = Number(arg("concurrency", "2"));
  const caseIds = (arg("cases") ?? DEFAULT_CASES.join(",")).split(",");
  const label = arg("label", `${provider}-${model.replace(/[^a-zA-Z0-9.-]+/g, "_")}-${new Date().toISOString().slice(0, 10)}`)!;

  let llm: LLMProvider;
  let temps: Array<number | undefined>;
  let seeds: SeedStrategy[];
  if (provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
    llm = new AnthropicProvider({ apiKey, defaultModel: model });
    temps = [undefined];
    seeds = ["none"];
  } else {
    llm = new OpenAICompatibleProvider({
      apiKey: process.env.LLM_API_KEY || "not-needed",
      baseURL: arg("base-url", process.env.LLM_BASE_URL),
      defaultModel: model,
      label: "openai-compatible",
      logprobs: false,
    });
    temps = (arg("temps", "0,0.7,1")!).split(",").map(Number);
    seeds = (arg("seeds", "none,fixed")!).split(",") as SeedStrategy[];
  }

  const all = loadDataset("datasets");
  const cases = caseIds.map((id) => {
    const c = all.find((x) => x.id === id);
    if (!c) throw new Error(`unknown case "${id}"`);
    if (c.assertions.some((a) => a.type === "rubric")) throw new Error(`case "${id}" needs a judge; pick cases with deterministic assertions`);
    return c;
  });

  const cells = [];
  const started = new Date().toISOString();
  for (const c of cases) {
    for (const temperature of temps) {
      for (const seedStrategy of seeds) {
        const t0 = Date.now();
        const calls = await runRepeated({ llm, messages: messagesFor(c), runs, temperature, seedStrategy, baseSeed: 1234, caseId: c.id, concurrency, maxTokens: 400 });
        const errors = calls.filter((x) => x.error).length;
        console.log(`${c.id}  T=${temperature ?? "default"}  seed=${seedStrategy}  ${runs} runs in ${((Date.now() - t0) / 1000).toFixed(1)}s  errors=${errors}`);
        cells.push({
          caseId: c.id,
          temperature: temperature ?? null,
          seedStrategy,
          calls: calls.map((x) => ({
            index: x.index,
            seed: x.seed ?? null,
            text: x.completion?.text ?? null,
            model: x.completion?.model ?? null,
            usage: x.completion?.usage ?? null,
            error: x.error ?? null,
            durationMs: x.durationMs,
          })),
        });
      }
    }
  }
  const dir = join("experiments", "flakiness", "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${label}.json`);
  writeFileSync(
    file,
    JSON.stringify({ label, provider, model, runs, startedAt: started, finishedAt: new Date().toISOString(), node: process.version, cells }, null, 1) + "\n",
  );
  console.log(`\nwrote ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * The loader keeps a case's retrieved `context` beside the messages, so a model
 * called with `c.input` alone never sees it. Put it in the user turn, the way a
 * RAG app would, so the RAG cases test the model and not a missing prompt.
 */
function messagesFor(c: EvalCase): ChatMessage[] {
  if (!c.context?.length) return c.input;
  const docs = c.context.map((d, i) => `[${i + 1}] ${d}`).join("\n");
  return c.input.map((m, i) =>
    i === c.input.length - 1 && m.role === "user"
      ? { ...m, content: `Context:\n${docs}\n\nQuestion: ${m.content}` }
      : m,
  );
}
