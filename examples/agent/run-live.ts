/**
 * Runs the same seven scenarios and checks against a real Claude model instead of the rule-based agent.
 *   ANTHROPIC_API_KEY=... npm run eval:agent:live -- --model <model-id> --repeat 5
 * Prints, per scenario, how many of the repeated runs passed answer checks and trajectory checks.
 * Not part of CI: it needs a key, costs money and is not deterministic.
 */
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicToolPolicy, checkRun, runAgent } from "../../src/agent";
import { SCENARIOS } from "./scenarios";
import { SYSTEM_PROMPT, trailheadToolbox, trailheadTools } from "./trailhead-tools";

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const model = arg("model", process.env.LLM_MODEL);
  if (!apiKey || !model) {
    console.error("Set ANTHROPIC_API_KEY and pass --model <id> (or LLM_MODEL).");
    process.exit(2);
  }
  const repeat = Number(arg("repeat", "3"));
  const policy = new AnthropicToolPolicy({ client: new Anthropic({ apiKey }), model, system: SYSTEM_PROMPT, tools: trailheadTools(), temperature: 0 });

  let allPassed = true;
  for (const s of SCENARIOS) {
    let answerOk = 0;
    let trajectoryOk = 0;
    const failures = new Map<string, number>();
    for (let i = 0; i < repeat; i++) {
      const toolbox = trailheadToolbox();
      s.setup?.(toolbox);
      const run = await runAgent({ policy, toolbox, userMessage: s.userMessage });
      const a = checkRun(run, s.answer);
      const t = checkRun(run, s.trajectory);
      if (a.passed) answerOk++;
      if (t.passed) trajectoryOk++;
      for (const f of [...a.failures, ...t.failures]) failures.set(f, (failures.get(f) ?? 0) + 1);
    }
    allPassed &&= answerOk === repeat && trajectoryOk === repeat;
    console.log(`${s.id.padEnd(28)} answer ${answerOk}/${repeat}  trajectory ${trajectoryOk}/${repeat}`);
    for (const [f, n] of failures) console.log(`    ${n}x ${f}`);
  }
  process.exit(allPassed ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
