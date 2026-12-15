import Anthropic from "@anthropic-ai/sdk";
import type { ToolDefinition } from "./toolbox";
import type { AgentAction, AgentPolicy, AgentTranscript } from "./types";

/** The slice of the Anthropic client this adapter uses, so tests can pass a fake. */
export interface MessagesClient {
  messages: { create(body: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
}

export interface AnthropicToolPolicyOptions {
  client: MessagesClient;
  model: string;
  system: string;
  tools: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
}

/**
 * Runs a real Claude model as the agent under test, so the same scenarios and assertions that
 * grade a scripted agent offline can grade a live one. The transcript is rebuilt into messages on
 * every turn (one tool_use and one tool_result per recorded call), and parallel tool use is
 * disabled so each turn maps to one call.
 */
export class AnthropicToolPolicy implements AgentPolicy {
  readonly name: string;

  constructor(private readonly opts: AnthropicToolPolicyOptions) {
    this.name = `anthropic:${opts.model}`;
  }

  /** The request body for the next turn. Public so tests can check the conversion. */
  buildRequest(t: AgentTranscript): Anthropic.MessageCreateParamsNonStreaming {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: t.userMessage }];
    for (const call of t.calls) {
      const id = `toolu_${String(call.index).padStart(4, "0")}`;
      messages.push({ role: "assistant", content: [{ type: "tool_use", id, name: call.name, input: call.args }] });
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: call.outcome.ok ? JSON.stringify(call.outcome.value) : call.outcome.error,
            is_error: !call.outcome.ok,
          },
        ],
      });
    }
    return {
      model: this.opts.model,
      system: this.opts.system,
      max_tokens: this.opts.maxTokens ?? 1024,
      ...(this.opts.temperature !== undefined ? { temperature: this.opts.temperature } : {}),
      tools: this.opts.tools.map((d) => ({
        name: d.name,
        description: d.description,
        input_schema: d.input as unknown as Anthropic.Tool.InputSchema,
      })),
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
      messages,
    };
  }

  async next(t: AgentTranscript): Promise<AgentAction> {
    const res = await this.opts.client.messages.create(this.buildRequest(t));
    const toolUse = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (toolUse) return { type: "tool", name: toolUse.name, args: (toolUse.input ?? {}) as Record<string, unknown> };
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    return { type: "final", text };
  }
}
