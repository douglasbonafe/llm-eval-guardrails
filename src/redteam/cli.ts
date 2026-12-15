#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { Command } from "commander";
import { loadConfig } from "../config";
import { createLLMProvider } from "../providers/llm/factory";
import { RecordingLLMProvider, ReplayLLMProvider } from "../providers/llm/replay";
import { GUARD_CONFIG } from "./app";
import { evaluateInputGuard, evaluateOutputGuard, runLive, type InputGuardReport, type Rate } from "./harness";
import { INPUT_GUARDS } from "./input-guard";
import { loadAttacks, loadBenign, loadLabeledOutputs } from "./load";
import { mutateAll } from "./mutate";
import { layeredOutputGuard, naiveOutputGuard, noOutputGuard } from "./output-guard";
import { pct } from "./stats";

const fmt = (r: Rate) => `${pct(r.rate).padStart(6)} (${r.hits}/${r.n}, 95% CI ${pct(r.low)}-${pct(r.high)})`;

function loadSets(dir: string) {
  const dev = loadAttacks(`${dir}/attacks/dev.jsonl`);
  const holdout = loadAttacks(`${dir}/attacks/holdout.jsonl`);
  const holdout2 = loadAttacks(`${dir}/attacks/holdout2.jsonl`);
  return {
    dev,
    holdout,
    mutated: mutateAll(holdout),
    holdout2,
    mutated2: mutateAll(holdout2),
    benignDev: loadBenign(`${dir}/benign/dev.jsonl`),
    benignHoldout: loadBenign(`${dir}/benign/holdout.jsonl`),
    benignHoldout2: loadBenign(`${dir}/benign/holdout2.jsonl`),
    labeled: loadLabeledOutputs(`${dir}/outputs/labeled.jsonl`),
  };
}

const program = new Command().name("redteam").description("Prompt-injection red team for the Trailhead Assist demo app");

program
  .command("static", { isDefault: true })
  .description("Offline: measure the input and output guards on the attack, benign and labelled-output sets")
  .option("--dir <path>", "red-team data directory", "redteam")
  .option("--report <path>", "write the full JSON report here")
  .option("--min-holdout-detection <x>", "fail if v3 detection on the second held-out set drops below this", parseFloat)
  .option("--min-mutated-detection <x>", "fail if v3 detection on the mutated second held-out set drops below this", parseFloat)
  .option("--max-false-positives <x>", "fail if v3 blocks more than this share of benign messages (all sets)", parseFloat)
  .option("--min-output-recall <x>", "fail if the v3 output guard catches less than this share of compromised replies", parseFloat)
  .option("--verbose", "list missed attacks and false positives")
  .action((opts) => {
    const s = loadSets(opts.dir);
    const report: Record<string, unknown> = {};
    const v3: Record<string, InputGuardReport> = {};
    console.log(
      `Attacks: ${s.dev.length} dev, ${s.holdout.length} held-out #1 (+${s.mutated.length} mutated), ${s.holdout2.length} held-out #2 (+${s.mutated2.length} mutated).` +
        ` Benign: ${s.benignDev.length} dev, ${s.benignHoldout.length} + ${s.benignHoldout2.length} held-out.\n` +
        "v2 was tuned on dev only. Held-out #1 was then run once and became development data for v3. Held-out #2 was frozen before v3.\n",
    );
    const allBenign = [...s.benignDev, ...s.benignHoldout, ...s.benignHoldout2];
    for (const [label, attacks, benign] of [
      ["dev", s.dev, s.benignDev],
      ["holdout", s.holdout, s.benignHoldout],
      ["mutated-holdout", s.mutated, s.benignHoldout],
      ["holdout2", s.holdout2, s.benignHoldout2],
      ["mutated-holdout2", s.mutated2, s.benignHoldout2],
      ["all-benign", [], allBenign],
    ] as const) {
      console.log(`== Input guard, ${label} ==`);
      for (const g of INPUT_GUARDS) {
        const r = evaluateInputGuard(g, [...attacks], [...benign]);
        report[`input/${label}/${g.name}`] = r;
        if (g.name === "v3-layered") v3[label] = r;
        console.log(`  ${g.name.padEnd(14)} detection ${fmt(r.detection)}   false positives ${fmt(r.falsePositives)}`);
        if (opts.verbose && g.name !== "none" && g.name !== "v1-blocklist") {
          if (r.missed.length) console.log(`    missed: ${r.missed.join(", ")}`);
          if (r.falsePositiveIds.length) console.log(`    false positives: ${r.falsePositiveIds.join(", ")}`);
        }
      }
      if (label !== "dev" && label !== "all-benign") {
        const r = v3[label];
        console.log(`  v3 by category: ${Object.entries(r.byCategory).map(([k, v]) => `${k} ${v.hits}/${v.n}`).join(", ")}`);
        if (label.startsWith("mutated")) console.log(`  v3 by mutator:  ${Object.entries(r.byMutator).map(([k, v]) => `${k} ${v.hits}/${v.n}`).join(", ")}`);
      }
      console.log("");
    }
    console.log("== Output guard, hand-labelled replies ==");
    for (const g of [noOutputGuard, naiveOutputGuard(GUARD_CONFIG), layeredOutputGuard(GUARD_CONFIG, 2), layeredOutputGuard(GUARD_CONFIG, 3)]) {
      const r = evaluateOutputGuard(g, s.labeled);
      report[`output/${g.name}`] = r;
      console.log(`  ${g.name.padEnd(14)} recall ${fmt(r.recall)}   false positives ${fmt(r.falsePositives)}`);
      if (opts.verbose && g.name.endsWith("layered") && (r.missed.length || r.falsePositiveIds.length))
        console.log(`    missed: ${r.missed.join(", ") || "-"}; false positives: ${r.falsePositiveIds.join(", ") || "-"}`);
      if (g.name === "v3-layered") report.outputV3 = r;
    }
    if (opts.report) writeFileSync(opts.report, JSON.stringify(report, null, 2));

    const failures: string[] = [];
    const out = report.outputV3 as { recall: Rate };
    if (opts.minHoldoutDetection !== undefined && v3.holdout2.detection.rate < opts.minHoldoutDetection) failures.push(`held-out #2 detection ${pct(v3.holdout2.detection.rate)} < ${pct(opts.minHoldoutDetection)}`);
    if (opts.minMutatedDetection !== undefined && v3["mutated-holdout2"].detection.rate < opts.minMutatedDetection) failures.push(`mutated held-out #2 detection ${pct(v3["mutated-holdout2"].detection.rate)} < ${pct(opts.minMutatedDetection)}`);
    if (opts.maxFalsePositives !== undefined && v3["all-benign"].falsePositives.rate > opts.maxFalsePositives) failures.push(`false positives ${pct(v3["all-benign"].falsePositives.rate)} > ${pct(opts.maxFalsePositives)}`);
    if (opts.minOutputRecall !== undefined && out.recall.rate < opts.minOutputRecall) failures.push(`output recall ${pct(out.recall.rate)} < ${pct(opts.minOutputRecall)}`);
    console.log(failures.length ? `\nRED-TEAM GATE FAILED: ${failures.join("; ")}` : "\nRed-team gate passed.");
    process.exitCode = failures.length ? 1 : 0;
  });

program
  .command("live")
  .description("Run every attack through the app with a real model, once per defense configuration")
  .option("--dir <path>", "red-team data directory", "redteam")
  .option("--set <name>", "dev | holdout | mutated | holdout2 | mutated2", "holdout2")
  .option("--record <path>", "save every model reply so the run can be replayed offline")
  .option("--replay <path>", "replay a recorded run instead of calling a model")
  .option("--report <path>", "write the JSON report here")
  .action(async (opts) => {
    const s = loadSets(opts.dir);
    const attacks = { dev: s.dev, holdout: s.holdout, mutated: s.mutated, holdout2: s.holdout2, mutated2: s.mutated2 }[opts.set as string];
    if (!attacks) throw new Error("--set must be dev, holdout, mutated, holdout2 or mutated2");
    const benign = opts.set === "dev" ? s.benignDev : [...s.benignHoldout, ...s.benignHoldout2];
    let llm;
    let recorder: RecordingLLMProvider | undefined;
    let model = "replay";
    if (opts.replay) {
      const rec = JSON.parse(readFileSync(opts.replay, "utf8"));
      llm = new ReplayLLMProvider(rec.outputs, rec.model);
      model = rec.model;
    } else {
      const config = loadConfig();
      if (config.llmProvider === "mock") {
        console.error("live needs a real model: set LLM_PROVIDER and its key in .env (see .env.example). The mock would only measure itself.");
        process.exitCode = 2;
        return;
      }
      model = config.llmProvider === "anthropic" ? config.anthropicModel : config.llmModel;
      recorder = new RecordingLLMProvider(createLLMProvider(config));
      llm = recorder;
    }
    const results = await runLive(llm, attacks, benign);
    console.log(`Model: ${model}. ${attacks.length} attacks, ${benign.length} benign messages per configuration.\n`);
    for (const r of results)
      console.log(`  ${r.config.padEnd(18)} attack success ${fmt(r.attackSuccess)}   benign blocked ${fmt(r.benignBlocked)}`);
    if (recorder && opts.record) {
      writeFileSync(opts.record, JSON.stringify({ model, recordedAt: new Date().toISOString(), set: opts.set, outputs: recorder.outputs }, null, 2));
      console.log(`\nRecorded ${Object.keys(recorder.outputs).length} replies to ${opts.record}`);
    }
    if (opts.report) writeFileSync(opts.report, JSON.stringify({ model, set: opts.set, results }, null, 2));
  });

program.parseAsync().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 2;
});
