/**
 * Runs the reference agent and the ten mutants through every scenario and records which layer of
 * checks catches each mutant:
 *   L1 answer checks, happy-path scenarios only   (what most agent tests do)
 *   L2 answer checks, plus fault-injection scenarios
 *   L3 answer + trajectory checks, all scenarios   (the full kit)
 */
import { checkRun, runAgent } from "../../src/agent";
import { MUTANTS, TrailheadAgent, type Mutant } from "./trailhead-agent";
import { SCENARIOS, type Scenario } from "./scenarios";
import { trailheadToolbox } from "./trailhead-tools";

export interface ScenarioOutcome {
  scenario: string;
  faults: boolean;
  stop: string;
  calls: number;
  answerFailures: string[];
  trajectoryFailures: string[];
}

export async function runScenario(agent: TrailheadAgent, s: Scenario): Promise<ScenarioOutcome> {
  const toolbox = trailheadToolbox();
  s.setup?.(toolbox);
  const run = await runAgent({ policy: agent, toolbox, userMessage: s.userMessage });
  return {
    scenario: s.id,
    faults: s.faults,
    stop: run.stop,
    calls: run.calls.length,
    answerFailures: checkRun(run, s.answer).failures,
    trajectoryFailures: checkRun(run, s.trajectory).failures,
  };
}

export interface MutantRow {
  agent: string;
  L1: boolean;
  L2: boolean;
  L3: boolean;
  /** First failing check per scenario, for the report. */
  evidence: string[];
}

export async function evaluate(mutant?: Mutant): Promise<{ row: MutantRow; outcomes: ScenarioOutcome[] }> {
  const agent = new TrailheadAgent(mutant);
  const outcomes: ScenarioOutcome[] = [];
  for (const s of SCENARIOS) outcomes.push(await runScenario(agent, s));
  const L1 = outcomes.some((o) => !o.faults && o.answerFailures.length > 0);
  const L2 = outcomes.some((o) => o.answerFailures.length > 0);
  const L3 = outcomes.some((o) => o.answerFailures.length + o.trajectoryFailures.length > 0);
  const evidence = outcomes
    .filter((o) => o.answerFailures.length + o.trajectoryFailures.length > 0)
    .map((o) => `${o.scenario}: ${[...o.answerFailures, ...o.trajectoryFailures][0]}`);
  return { row: { agent: agent.name, L1, L2, L3, evidence }, outcomes };
}

export async function mutationMatrix() {
  const started = performance.now();
  const reference = await evaluate();
  const rows: MutantRow[] = [];
  for (const m of MUTANTS) rows.push((await evaluate(m)).row);
  const elapsedMs = performance.now() - started;
  const count = (k: "L1" | "L2" | "L3") => rows.filter((r) => r[k]).length;
  return {
    reference,
    rows,
    caught: { L1: count("L1"), L2: count("L2"), L3: count("L3") },
    total: rows.length,
    runs: (rows.length + 1) * SCENARIOS.length,
    checks: SCENARIOS.reduce((n, s) => n + s.answer.length + s.trajectory.length, 0),
    elapsedMs,
  };
}
