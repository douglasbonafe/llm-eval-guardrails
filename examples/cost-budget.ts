/**
 * Cost as a testable requirement, on the Trailhead Assist case set.
 *
 *   npm run cost
 *
 * Runs the support assistant through a CostMeter five times: the current
 * version (the baseline) and four changes teams make every week. Each run is
 * checked against one cost budget. The script exits 1 if any run's outcome
 * (pass or block) differs from what is expected below, so CI turns red if the
 * cost gate stops catching a regression.
 *
 * Token counts come from the o200k_base tokenizer, offline, on the real prompt
 * text and on the recorded answers in datasets/responses/. The answers are
 * hand-written, so output tokens describe those answers, not a live model.
 * Claude uses its own tokenizer, so treat absolute dollars as an estimate and
 * the differences between runs as the signal. With a live provider the meter
 * uses the usage the API reports instead (see README).
 */
import { join } from "node:path";
import {
  CostMeter,
  evaluateCostBudget,
  formatMoney,
  loadDataset,
  loadPriceTable,
  loadResponseSet,
  type ChatMessage,
  type CompletionOptions,
  type CompletionResult,
  type CostBudget,
  type CostReport,
  type EvalCase,
  type LLMProvider,
} from "../src";

const root = join(__dirname, "..");
const prices = loadPriceTable(join(root, "pricing", "anthropic.json"));
const cases = loadDataset(join(root, "datasets"));
const good = loadResponseSet(join(root, "datasets", "responses", "good.json")).outputs;
const degraded = loadResponseSet(join(root, "datasets", "responses", "degraded.json")).outputs;

const BASE_MODEL = "claude-sonnet-5-5";

/**
 * The budget. maxIncreaseVsBaseline and maxCallsPerTask are the rules most teams
 * need first: they hold the line against drift without anyone choosing a dollar
 * figure. maxCostPerTask is the hard ceiling; set yours from what one task is
 * worth to the business. Here it is 2x the most expensive baseline task, which
 * is a placeholder, not a recommendation.
 */
function budgetFor(baseline: CostReport): CostBudget {
  const worst = Math.max(...baseline.tasks.map((t) => t.cost));
  return {
    maxIncreaseVsBaseline: 0.25,
    maxCallsPerTask: 2,
    maxCostPerTask: 2 * worst,
  };
}

// ---------------------------------------------------------------------------
// The app under test: how Trailhead Assist turns a case into model calls.
// ---------------------------------------------------------------------------

/** Replays a recorded answer per case. Reports no usage, so the meter counts tokens. */
class Recorded implements LLMProvider {
  readonly name = "recorded";
  constructor(private readonly outputs: Record<string, string>) {}
  async complete(o: CompletionOptions): Promise<CompletionResult> {
    // A self-check call answers "OK"; everything else replays the case's answer.
    if (o.messages[0]?.content.startsWith(SELF_CHECK)) return { text: "OK", model: this.name };
    const text = this.outputs[o.caseId ?? ""];
    if (text === undefined) throw new Error(`No recorded output for ${o.caseId}`);
    return { text, model: this.name };
  }
}

const SELF_CHECK = "You review answers from a support assistant.";

function withContext(c: EvalCase): ChatMessage[] {
  const msgs = c.input.map((m) => ({ ...m }));
  if (c.context?.length) {
    const user = msgs[msgs.length - 1];
    user.content = `Policy excerpts:\n${c.context.map((x) => `- ${x}`).join("\n")}\n\nCustomer: ${user.content}`;
  }
  return msgs;
}

/** Every case in the set as a worked example: the "just add few-shot examples" fix. */
function fewShotBlock(): string {
  const shots = cases.map((c) => `Customer: ${c.input[c.input.length - 1].content}\nAssistant: ${good[c.id]}`);
  return `\n\nExamples of good answers:\n\n${shots.join("\n\n")}`;
}

interface Variant {
  name: string;
  what: string;
  model: string;
  outputs: Record<string, string>;
  expect: "pass" | "block";
  run(llm: LLMProvider, c: EvalCase, model: string): Promise<void>;
}

const once = async (llm: LLMProvider, c: EvalCase, model: string, messages = withContext(c)) => {
  await llm.complete({ messages, model, caseId: c.id, temperature: 0 });
};

const variants: Variant[] = [
  {
    name: "baseline",
    what: `current prompt, ${BASE_MODEL}, one call per ticket`,
    model: BASE_MODEL,
    outputs: good,
    expect: "pass",
    run: once,
  },
  {
    name: "few-shot",
    what: "all 28 cases pasted into the system prompt as examples",
    model: BASE_MODEL,
    outputs: good,
    expect: "block",
    run: (llm, c, model) => {
      const msgs = withContext(c);
      if (msgs[0].role === "system") msgs[0].content += fewShotBlock();
      else msgs.unshift({ role: "system", content: fewShotBlock() });
      return once(llm, c, model, msgs);
    },
  },
  {
    name: "self-check",
    what: "a second call reviews every answer before it is sent",
    model: BASE_MODEL,
    outputs: good,
    expect: "block",
    run: async (llm, c, model) => {
      const msgs = withContext(c);
      const first = await llm.complete({ messages: msgs, model, caseId: c.id, temperature: 0 });
      await llm.complete({
        model,
        caseId: c.id,
        temperature: 0,
        messages: [
          { role: "system", content: `${SELF_CHECK} Reply OK if the answer is correct and follows the policy, else explain the problem.` },
          { role: "user", content: `${msgs.map((m) => `${m.role}: ${m.content}`).join("\n")}\n\nAnswer to review:\n${first.text}` },
        ],
      });
    },
  },
  {
    name: "retry-on-bad-json",
    what: "retry up to 3 times when a JSON answer does not parse; the model wraps JSON in prose on 2 tickets",
    model: BASE_MODEL,
    // Two format tickets get the defective answers from degraded.json, the rest stay good.
    outputs: { ...good, "json-ticket-triage": degraded["json-ticket-triage"], "json-extract-return": degraded["json-extract-return"] },
    expect: "block",
    run: async (llm, c, model) => {
      const wantsJson = c.id.startsWith("json-");
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await llm.complete({ messages: withContext(c), model, caseId: c.id, temperature: 0 });
        if (!wantsJson) return;
        try {
          JSON.parse(res.text);
          return;
        } catch {
          /* retry */
        }
      }
    },
  },
  {
    name: "swap-to-haiku",
    what: "same prompt on claude-haiku-5-5 (quality still has to pass the quality gate)",
    model: "claude-haiku-5-5",
    outputs: good,
    expect: "pass",
    run: once,
  },
  {
    name: "swap-to-opus",
    what: "same prompt on claude-opus-5-5",
    model: "claude-opus-5-5",
    outputs: good,
    expect: "block",
    run: once,
  },
];

async function measure(v: Variant): Promise<CostReport> {
  const meter = new CostMeter({ inner: new Recorded(v.outputs), prices, model: v.model });
  for (const c of cases) await v.run(meter, c, v.model);
  return meter.report();
}

export interface VariantResult {
  name: string;
  what: string;
  model: string;
  expect: "pass" | "block";
  passed: boolean;
  meanCostPerTask: number;
  p95CostPerTask: number;
  maxCalls: number;
  inputTokens: number;
  outputTokens: number;
  violations: string[];
}

export async function runCostScenarios(): Promise<{ baseline: CostReport; budget: CostBudget; results: VariantResult[] }> {
  const baseline = await measure(variants[0]);
  const budget = budgetFor(baseline);
  const results: VariantResult[] = [];
  for (const v of variants) {
    const report = v.name === "baseline" ? baseline : await measure(v);
    const gate = evaluateCostBudget(report, budget, baseline);
    results.push({
      name: v.name,
      what: v.what,
      model: v.model,
      expect: v.expect,
      passed: gate.passed,
      meanCostPerTask: gate.meanCostPerTask,
      p95CostPerTask: gate.p95CostPerTask,
      maxCalls: Math.max(...report.tasks.map((t) => t.calls)),
      inputTokens: report.tasks.reduce((s, t) => s + t.inputTokens, 0),
      outputTokens: report.tasks.reduce((s, t) => s + t.outputTokens, 0),
      violations: gate.violations.map((x) => `${x.rule}: ${x.message}`),
    });
  }
  return { baseline, budget, results };
}

async function main() {
  const { baseline, budget, results } = await runCostScenarios();
  const cur = baseline.currency;
  console.log(`Prices: ${baseline.priceSource} (retrieved ${baseline.priceDate}). Tokens: o200k_base estimate, ${cases.length} tickets per run.`);
  console.log(`Budget: mean cost/ticket at most +${(budget.maxIncreaseVsBaseline! * 100).toFixed(0)}% vs baseline, at most ${budget.maxCallsPerTask} calls/ticket, at most ${formatMoney(budget.maxCostPerTask!, cur)} per ticket.\n`);
  const rows = results.map((r) => [
    r.name,
    r.model,
    String(r.inputTokens),
    String(r.outputTokens),
    formatMoney(r.meanCostPerTask, cur),
    formatMoney(r.p95CostPerTask, cur),
    `${(r.meanCostPerTask / baseline.meanCostPerTask).toFixed(2)}x`,
    String(r.maxCalls),
    r.passed ? "PASS" : "BLOCK",
  ]);
  const head = ["run", "model", "in tok", "out tok", "mean/ticket", "p95/ticket", "vs base", "max calls", "gate"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((x, i) => x.padEnd(widths[i])).join("  ");
  console.log(line(head));
  rows.forEach((r) => console.log(line(r)));

  let ok = true;
  console.log("");
  for (const r of results) {
    const got = r.passed ? "pass" : "block";
    if (got !== r.expect) ok = false;
    console.log(`${got === r.expect ? "ok  " : "FAIL"} ${r.name}: ${r.what}. Expected ${r.expect}, got ${got}.`);
    for (const v of r.violations.slice(0, 3)) console.log(`       ${v}`);
    if (r.violations.length > 3) console.log(`       ... and ${r.violations.length - 3} more`);
  }
  console.log(ok ? "\nCOST SELF-TEST OK: the budget passed what it should and blocked every regression." : "\nCOST SELF-TEST FAILED: an outcome changed.");
  process.exit(ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
