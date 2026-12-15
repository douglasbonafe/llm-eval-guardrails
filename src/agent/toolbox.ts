import type { ToolArgs, ToolCallRecord, ToolInputSchema, ToolOutcome } from "./types";

export type ToolHandler = (args: ToolArgs) => unknown | Promise<unknown>;

export interface ToolDefinition {
  name: string;
  description: string;
  input: ToolInputSchema;
  handler: ToolHandler;
}

/**
 * A scripted fault for one tool. "error" makes the call fail with that message; "timeout" fails it
 * with a timeout message at once (no real waiting, so tests stay fast and deterministic).
 */
export type Fault = { error: string } | { timeout: true };

/**
 * Mock tools for agent tests. Each tool has a fake handler; faults can be queued per tool
 * (fail the next N calls) or made permanent (fail every call). Every call is recorded,
 * including the rejected ones, so assertions can inspect the exact trajectory.
 */
export class MockToolbox {
  private readonly tools = new Map<string, ToolDefinition>();
  private readonly queued = new Map<string, Fault[]>();
  private readonly permanent = new Map<string, Fault>();
  readonly calls: ToolCallRecord[] = [];

  constructor(tools: ToolDefinition[]) {
    for (const t of tools) {
      if (this.tools.has(t.name)) throw new Error(`duplicate tool "${t.name}"`);
      this.tools.set(t.name, t);
    }
  }

  /** The tool definitions, for adapters that must describe tools to a model. */
  definitions(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  /** Fail the next `times` calls to `name`, then behave normally. */
  failNext(name: string, fault: Fault, times = 1): this {
    this.assertKnown(name);
    const q = this.queued.get(name) ?? [];
    for (let i = 0; i < times; i++) q.push(fault);
    this.queued.set(name, q);
    return this;
  }

  /** Fail every call to `name`. */
  failAlways(name: string, fault: Fault): this {
    this.assertKnown(name);
    this.permanent.set(name, fault);
    return this;
  }

  async call(name: string, args: ToolArgs): Promise<ToolCallRecord> {
    const index = this.calls.length;
    const tool = this.tools.get(name);
    let record: ToolCallRecord;

    if (!tool) {
      record = { index, name, args, outcome: { ok: false, error: `unknown tool "${name}"` }, rejected: "unknown-tool" };
    } else {
      const problem = validateArgs(tool.input, args);
      if (problem) {
        record = { index, name, args, outcome: { ok: false, error: `invalid arguments: ${problem}` }, rejected: "invalid-args" };
      } else {
        record = { index, name, args, outcome: await this.execute(tool, args) };
      }
    }
    this.calls.push(record);
    return record;
  }

  private async execute(tool: ToolDefinition, args: ToolArgs): Promise<ToolOutcome> {
    const fault = this.queued.get(tool.name)?.shift() ?? this.permanent.get(tool.name);
    if (fault) return { ok: false, error: "timeout" in fault ? `${tool.name} timed out` : fault.error };
    try {
      return { ok: true, value: await tool.handler(args) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private assertKnown(name: string): void {
    if (!this.tools.has(name)) throw new Error(`unknown tool "${name}"`);
  }
}

/** Checks required keys, primitive types and (when closed) unexpected keys. Returns a problem or null. */
export function validateArgs(schema: ToolInputSchema, args: ToolArgs): string | null {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "arguments must be an object";
  for (const key of schema.required ?? []) {
    if (args[key] === undefined) return `missing "${key}"`;
  }
  for (const [key, value] of Object.entries(args)) {
    const prop = schema.properties[key];
    if (!prop) {
      if (schema.additionalProperties === false) return `unexpected "${key}"`;
      continue;
    }
    const ok =
      prop.type === "integer" ? Number.isInteger(value) :
      prop.type === "number" ? typeof value === "number" && Number.isFinite(value) :
      typeof value === prop.type;
    if (!ok) return `"${key}" must be ${prop.type}`;
  }
  return null;
}
