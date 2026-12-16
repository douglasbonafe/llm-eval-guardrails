/**
 * Flaky by nature: the same case judged three ways against a sampling model.
 *   npm run eval:flaky
 *
 * Offline. StochasticMockProvider samples from hand-written answer weights, so the
 * numbers below show how the statistics behave, not how any real model behaves.
 * Seeds are fixed, so the output is the same on every machine and CI can pin it.
 */
import { exactMatch, matchesRegex } from "../src/assertions/index";
import { StochasticMockProvider } from "../src/providers/llm/stochastic-mock";
import { evaluateRepeated, runRepeated } from "../src/stochastic/repeat";
import { runSequential } from "../src/stochastic/sequential";
import type { EvalCase } from "../src/types";

const deadline: EvalCase = {
  id: "return-deadline",
  input: [{ role: "user", content: "Delivered March 3, 30-day returns counting the next day as day 1. Last day? Answer 'Month D'." }],
  assertions: [exactMatch("April 2")],
};
const deadlineSemantic: EvalCase = {
  ...deadline,
  // Same intent, written for a sampling model: the date is what matters, not the casing or a trailing period.
  assertions: [matchesRegex("^\\s*april\\s+2\\b\\.?\\s*$", "i")],
};

// 70% "April 2", 20% harmless variants, 10% wrong (off-by-one).
const llm = new StochasticMockProvider({
  "return-deadline": [
    { text: "April 2", weight: 70 },
    { text: "april 2", weight: 10 },
    { text: "April 2.", weight: 10 },
    { text: "April 3", weight: 10 },
  ],
});

async function main() {
  const failures: string[] = [];
  const check = (label: string, ok: boolean) => {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
    if (!ok) failures.push(label);
  };

  console.log("1. One run per build, exact match (the usual test):");
  const single = await runRepeated({ llm, messages: deadline.input, runs: 20, temperature: 1, seedStrategy: "per-run", baseSeed: 100, caseId: deadline.id });
  const singleEval = await evaluateRepeated(deadline, single);
  console.log(`   20 builds: ${singleEval.runs - singleEval.passes} red, ${singleEval.passes} green, same code every time`);

  console.log("\n2. 50 runs, exact match vs an assertion written for sampling, verdict at 90%:");
  const calls = await runRepeated({ llm, messages: deadline.input, runs: 50, temperature: 1, seedStrategy: "per-run", baseSeed: 1000, caseId: deadline.id });
  const exact = await evaluateRepeated(deadline, calls, { requiredRate: 0.9 });
  const semantic = await evaluateRepeated(deadlineSemantic, calls, { requiredRate: 0.85 });
  console.log(`   exact:    ${exact.verdict.verdict.toUpperCase()}  ${exact.verdict.reason}`);
  console.log(`   semantic: ${semantic.verdict.verdict.toUpperCase()}  ${semantic.verdict.reason} (bar 85%)`);
  console.log(`   distinct outputs: ${exact.diversity.distinct}, modal share ${(exact.diversity.modalShare * 100).toFixed(0)}%`);

  console.log("\n3. Sequential test (SPRT): stop as soon as the evidence is enough:");
  let i = 0;
  const sprt = await runSequential(
    async () => {
      const [call] = await runRepeated({ llm, messages: deadline.input, runs: 1, temperature: 1, seedStrategy: "fixed", baseSeed: 5000 + i++, caseId: deadline.id });
      return (await evaluateRepeated(deadlineSemantic, [call])).passes === 1;
    },
    { goodRate: 0.9, badRate: 0.7, maxRuns: 100 },
  );
  console.log(`   ${sprt.verdict.toUpperCase()} after ${sprt.runs} runs (${sprt.passes} passed)`);

  console.log("\nExpected outcomes:");
  check("single-run exact match is red in some builds and green in others", singleEval.passes > 0 && singleEval.passes < singleEval.runs);
  check("exact match over 50 runs is not a pass", exact.verdict.verdict !== "pass");
  check("the sampling-aware assertion passes more runs than exact match", semantic.passes > exact.passes);
  check("SPRT decides before 100 runs", sprt.verdict !== "inconclusive");
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
