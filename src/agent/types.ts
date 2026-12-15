/**
 * Types for testing tool-calling agents.
 *
 * The agent under test is a policy: given everything that happened so far, it either calls one tool
 * or gives its final answer. The runner executes the tool against a mock toolbox, appends the outcome
 * to the transcript and asks again, until the agent answers or a guard stops it.
 */

/** A JSON-schema-like description of a tool's input, as tool-calling APIs expect it. */
export interface ToolInputSchema {
  type: "object";
  properties: Record<string, { type: "string" | "number" | "integer" | "boolean"; description?: string }>;
  required?: string[];
  additionalProperties?: boolean;
}

export type ToolArgs = Record<string, unknown>;

/** What a tool call produced: a value, or an error message the agent gets back instead. */
export type ToolOutcome = { ok: true; value: unknown } | { ok: false; error: string };

/** One tool call the agent made, with what it got back. */
export interface ToolCallRecord {
  /** 0-based position among all tool calls in the run. */
  index: number;
  name: string;
  args: ToolArgs;
  outcome: ToolOutcome;
  /** Set when the call was rejected before reaching the handler (unknown tool, bad arguments). */
  rejected?: "unknown-tool" | "invalid-args";
}

/** What the agent decided to do next. */
export type AgentAction =
  | { type: "tool"; name: string; args: ToolArgs }
  | { type: "final"; text: string };

/** Everything the policy sees when deciding its next action. */
export interface AgentTranscript {
  userMessage: string;
  calls: readonly ToolCallRecord[];
}

/** The agent under test. A scripted policy, a rule-based agent and a live model all fit here. */
export interface AgentPolicy {
  readonly name: string;
  next(transcript: AgentTranscript): Promise<AgentAction>;
}

/**
 * Why the run ended.
 * - final: the agent gave an answer.
 * - max-steps: it made more tool calls than the budget allows.
 * - loop: it repeated the same call (same tool, same arguments) more often than allowed.
 * - policy-error: the policy itself threw (for a live model: an API error).
 */
export type StopReason = "final" | "max-steps" | "loop" | "policy-error";

export interface AgentRun {
  policy: string;
  userMessage: string;
  calls: ToolCallRecord[];
  /** The final answer, or "" when a guard stopped the run. */
  final: string;
  stop: StopReason;
  /** Human-readable reason when stop is not "final". */
  stopDetail?: string;
  durationMs: number;
}
