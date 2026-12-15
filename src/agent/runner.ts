import type { MockToolbox } from "./toolbox";
import type { AgentPolicy, AgentRun, ToolArgs } from "./types";

export interface AgentRunOptions {
  policy: AgentPolicy;
  toolbox: MockToolbox;
  userMessage: string;
  /** Most tool calls allowed in one run. Default 12. */
  maxSteps?: number;
  /** Most times the exact same call (tool + arguments) may run. Default 3. */
  maxIdenticalCalls?: number;
}

/**
 * Runs the agent loop with two guards. Without them a looping agent hangs the test until the
 * framework's timeout, burns tokens against a live model, and reports nothing useful. With them
 * the run ends in milliseconds with stop = "loop" or "max-steps" and the trajectory that led there.
 */
export async function runAgent(opts: AgentRunOptions): Promise<AgentRun> {
  const maxSteps = opts.maxSteps ?? 12;
  const maxIdentical = opts.maxIdenticalCalls ?? 3;
  const { policy, toolbox, userMessage } = opts;
  const started = Date.now();
  const seen = new Map<string, number>();

  const done = (stop: AgentRun["stop"], final = "", stopDetail?: string): AgentRun => ({
    policy: policy.name,
    userMessage,
    calls: [...toolbox.calls],
    final,
    stop,
    stopDetail,
    durationMs: Date.now() - started,
  });

  for (;;) {
    let action;
    try {
      action = await policy.next({ userMessage, calls: toolbox.calls });
    } catch (e) {
      return done("policy-error", "", e instanceof Error ? e.message : String(e));
    }
    if (action.type === "final") return done("final", action.text);

    if (toolbox.calls.length >= maxSteps) {
      return done("max-steps", "", `more than ${maxSteps} tool calls`);
    }
    const key = callKey(action.name, action.args);
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count > maxIdentical) {
      return done("loop", "", `${action.name}(${stableJson(action.args)}) requested ${count} times`);
    }
    await toolbox.call(action.name, action.args);
  }
}

export function callKey(name: string, args: ToolArgs): string {
  return `${name}:${stableJson(args)}`;
}

/** JSON with sorted keys, so {a,b} and {b,a} count as the same call. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}
