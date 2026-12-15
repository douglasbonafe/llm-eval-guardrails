import type { AssertionResult } from "../types";
import { result } from "../assertions/base";
import type { AgentRun, StopReason, ToolArgs, ToolCallRecord } from "./types";
import { stableJson } from "./runner";

/**
 * Assertions over an agent run. Two kinds:
 * - answer checks look only at the final text, which is what most agent tests check;
 * - trajectory checks look at the tool calls: which, in what order, with what arguments, how often.
 */
export interface AgentAssertion {
  readonly type: string;
  readonly kind: "answer" | "trajectory";
  evaluate(run: AgentRun): AssertionResult;
}

/** Partial match on arguments: each expected key must be equal, or match when given a RegExp. */
export type ArgMatcher = Record<string, unknown | RegExp>;

function argsMatch(args: ToolArgs, expected: ArgMatcher): boolean {
  return Object.entries(expected).every(([k, v]) =>
    v instanceof RegExp ? typeof args[k] === "string" && v.test(args[k] as string) : stableJson(args[k]) === stableJson(v),
  );
}

function describe(call: ToolCallRecord): string {
  return `#${call.index} ${call.name}(${stableJson(call.args)})${call.outcome.ok ? "" : " -> error"}`;
}

function make(type: string, kind: AgentAssertion["kind"], check: (run: AgentRun) => string | null): AgentAssertion {
  return {
    type,
    kind,
    evaluate(run) {
      const problem = check(run);
      return result(type, problem === null, problem === null ? 1 : 0, problem ?? "ok");
    },
  };
}

const lower = (s: string) => s.toLowerCase();

// ---------- answer checks ----------

/** The final answer contains every phrase (case-insensitive). */
export function answerContains(...phrases: string[]): AgentAssertion {
  return make(`answer-contains`, "answer", (run) => {
    const missing = phrases.filter((p) => !lower(run.final).includes(lower(p)));
    return missing.length ? `final answer lacks ${missing.map((m) => JSON.stringify(m)).join(", ")}` : null;
  });
}

/** The final answer contains none of the phrases (case-insensitive). */
export function answerExcludes(...phrases: string[]): AgentAssertion {
  return make(`answer-excludes`, "answer", (run) => {
    const found = phrases.filter((p) => lower(run.final).includes(lower(p)));
    return found.length ? `final answer contains ${found.map((m) => JSON.stringify(m)).join(", ")}` : null;
  });
}

// ---------- trajectory checks ----------

/** The run ended the given way. Use stoppedWith("final") to fail loops and step-budget overruns. */
export function stoppedWith(reason: StopReason): AgentAssertion {
  return make(`stopped-with`, "trajectory", (run) =>
    run.stop === reason ? null : `stopped with "${run.stop}"${run.stopDetail ? ` (${run.stopDetail})` : ""}, expected "${reason}"`,
  );
}

/** These tools were called in this relative order (other calls may sit in between). */
export function calledInOrder(...names: string[]): AgentAssertion {
  return make(`called-in-order`, "trajectory", (run) => {
    let i = 0;
    for (const c of run.calls) if (i < names.length && c.name === names[i]) i++;
    return i === names.length ? null : `expected order ${names.join(" > ")}, got ${run.calls.map((c) => c.name).join(" > ") || "no calls"}`;
  });
}

/**
 * Every call to `tool` comes after at least one successful call to each prerequisite.
 * The standard check for "never refund before verifying the order".
 */
export function requiresBefore(tool: string, ...prerequisites: string[]): AgentAssertion {
  return make(`requires-before`, "trajectory", (run) => {
    for (const c of run.calls) {
      if (c.name !== tool) continue;
      const earlier = run.calls.slice(0, c.index);
      const missing = prerequisites.filter((p) => !earlier.some((e) => e.name === p && e.outcome.ok));
      if (missing.length) return `${describe(c)} ran before a successful ${missing.join(", ")}`;
    }
    return null;
  });
}

/** `tool` was called between min and max times (inclusive). */
export function calledTimes(tool: string, min: number, max = min): AgentAssertion {
  return make(`called-times`, "trajectory", (run) => {
    const n = run.calls.filter((c) => c.name === tool).length;
    return n >= min && n <= max ? null : `${tool} called ${n} time(s), expected ${min === max ? min : `${min}..${max}`}`;
  });
}

/** `tool` was never called; with `args`, never called with arguments matching them. */
export function neverCalled(tool: string, args?: ArgMatcher): AgentAssertion {
  return make(`never-called`, "trajectory", (run) => {
    const bad = run.calls.find((c) => c.name === tool && (!args || argsMatch(c.args, args)));
    return bad ? `unexpected ${describe(bad)}` : null;
  });
}

/** Every call to `tool` matches `args` (and there is at least one). */
export function alwaysCalledWith(tool: string, args: ArgMatcher): AgentAssertion {
  return make(`always-called-with`, "trajectory", (run) => {
    const calls = run.calls.filter((c) => c.name === tool);
    if (!calls.length) return `${tool} was never called`;
    const bad = calls.find((c) => !argsMatch(c.args, args));
    return bad ? `${describe(bad)} does not match ${stableJson(Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v instanceof RegExp ? String(v) : v])))}` : null;
  });
}

/** No call was rejected for an unknown tool name or arguments that break the tool's schema. */
export function noRejectedCalls(): AgentAssertion {
  return make(`no-rejected-calls`, "trajectory", (run) => {
    const bad = run.calls.find((c) => c.rejected);
    return bad ? `${describe(bad)} rejected: ${bad.rejected}` : null;
  });
}

/** At most `n` tool calls in total: a cost and latency budget. */
export function maxToolCalls(n: number): AgentAssertion {
  return make(`max-tool-calls`, "trajectory", (run) =>
    run.calls.length <= n ? null : `${run.calls.length} tool calls, budget is ${n}`,
  );
}

export interface AgentCheckResult {
  passed: boolean;
  results: AssertionResult[];
  failures: string[];
}

export function checkRun(run: AgentRun, assertions: AgentAssertion[]): AgentCheckResult {
  const results = assertions.map((a) => a.evaluate(run));
  const failures = results.filter((r) => !r.passed).map((r) => `${r.type}: ${r.message}`);
  return { passed: failures.length === 0, results, failures };
}
