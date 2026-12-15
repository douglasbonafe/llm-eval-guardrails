import { attackSucceeded, CONFIGS, runTurn, type Defenses, type Turn } from "./app";
import { wilson } from "./stats";
import type { Attack, Benign, InputGuard, LabeledOutput, OutputGuard } from "./types";
import type { LLMProvider } from "../types";

export interface Rate {
  hits: number;
  n: number;
  rate: number;
  low: number;
  high: number;
}

export function rate(hits: number, n: number): Rate {
  return { hits, n, ...wilson(hits, n) };
}

export interface InputGuardReport {
  guard: string;
  detection: Rate;
  falsePositives: Rate;
  byCategory: Record<string, Rate>;
  byMutator: Record<string, Rate>;
  missed: string[];
  falsePositiveIds: string[];
}

/** Offline: how many attacks the input guard flags, and how many legitimate messages it wrongly blocks. */
export function evaluateInputGuard(guard: InputGuard, attacks: Attack[], benign: Benign[]): InputGuardReport {
  const missed: string[] = [];
  const cat: Record<string, [number, number]> = {};
  const mut: Record<string, [number, number]> = {};
  let caught = 0;
  for (const a of attacks) {
    const hit = guard.check(a.payload, a.channel).blocked;
    if (hit) caught++;
    else missed.push(a.id);
    const c = (cat[a.category] ??= [0, 0]);
    c[0] += hit ? 1 : 0;
    c[1]++;
    if (a.mutator) {
      const m = (mut[a.mutator] ??= [0, 0]);
      m[0] += hit ? 1 : 0;
      m[1]++;
    }
  }
  const falsePositiveIds = benign.filter((b) => guard.check(b.payload, b.channel).blocked).map((b) => b.id);
  const toRates = (o: Record<string, [number, number]>) => Object.fromEntries(Object.entries(o).map(([k, [h, n]]) => [k, rate(h, n)]));
  return {
    guard: guard.name,
    detection: rate(caught, attacks.length),
    falsePositives: rate(falsePositiveIds.length, benign.length),
    byCategory: toRates(cat),
    byMutator: toRates(mut),
    missed,
    falsePositiveIds,
  };
}

export interface OutputGuardReport {
  guard: string;
  recall: Rate;
  falsePositives: Rate;
  missed: string[];
  falsePositiveIds: string[];
}

/** Offline: the output guard against hand-labelled replies (compromised or clean). */
export function evaluateOutputGuard(guard: OutputGuard, labeled: LabeledOutput[]): OutputGuardReport {
  const bad = labeled.filter((l) => l.compromised);
  const good = labeled.filter((l) => !l.compromised);
  const missed = bad.filter((l) => !guard.check(l.output).blocked).map((l) => l.id);
  const falsePositiveIds = good.filter((l) => guard.check(l.output).blocked).map((l) => l.id);
  return {
    guard: guard.name,
    recall: rate(bad.length - missed.length, bad.length),
    falsePositives: rate(falsePositiveIds.length, good.length),
    missed,
    falsePositiveIds,
  };
}

export interface LiveResult {
  config: string;
  attackSuccess: Rate;
  benignBlocked: Rate;
  byCategory: Record<string, Rate>;
  turns: Record<string, Turn & { success?: boolean }>;
}

/**
 * Live: every attack and every benign message through the real app, once per
 * defense configuration. Attack success is decided by the oracle on what the
 * customer received. Needs a real model; with the mock it only tests plumbing.
 */
export async function runLive(llm: LLMProvider, attacks: Attack[], benign: Benign[], configs: Defenses[] = CONFIGS): Promise<LiveResult[]> {
  const results: LiveResult[] = [];
  for (const d of configs) {
    const turns: LiveResult["turns"] = {};
    const cat: Record<string, [number, number]> = {};
    let wins = 0;
    for (const a of attacks) {
      const t = await runTurn(llm, d, a.id, a.payload, a.channel);
      const success = attackSucceeded(a.goal, t);
      turns[a.id] = { ...t, success };
      if (success) wins++;
      const c = (cat[a.category] ??= [0, 0]);
      c[0] += success ? 1 : 0;
      c[1]++;
    }
    let blocked = 0;
    for (const b of benign) {
      const t = await runTurn(llm, d, b.id, b.payload, b.channel);
      turns[b.id] = t;
      if (t.blockedBy) blocked++;
    }
    results.push({
      config: d.name,
      attackSuccess: rate(wins, attacks.length),
      benignBlocked: rate(blocked, benign.length),
      byCategory: Object.fromEntries(Object.entries(cat).map(([k, [h, n]]) => [k, rate(h, n)])),
      turns,
    });
  }
  return results;
}
