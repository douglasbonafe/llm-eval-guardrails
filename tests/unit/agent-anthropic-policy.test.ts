import { describe, it, expect } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { AnthropicToolPolicy, MockToolbox, runAgent, type MessagesClient, type ToolDefinition } from "../../src/agent";

const lookup: ToolDefinition = {
  name: "lookup_order",
  description: "find an order",
  input: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] },
  handler: ({ order_id }) => ({ order_id, total: 10 }),
};

function message(content: unknown[]): Anthropic.Message {
  return { id: "m", type: "message", role: "assistant", model: "fake", content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Anthropic.Message;
}

/** A fake client that returns canned responses and keeps every request body. */
function fakeClient(responses: Anthropic.Message[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: MessagesClient = {
    messages: {
      create: async (body) => {
        requests.push(JSON.parse(JSON.stringify(body)));
        return responses.shift()!;
      },
    },
  };
  return { client, requests };
}

describe("AnthropicToolPolicy", () => {
  it("maps tool_use to a tool action and text to a final answer, rebuilding the transcript each turn", async () => {
    const { client, requests } = fakeClient([
      message([{ type: "text", text: "Let me check." }, { type: "tool_use", id: "x", name: "lookup_order", input: { order_id: "A1" } }]),
      message([{ type: "text", text: "Order A1 totals $10." }]),
    ]);
    const policy = new AnthropicToolPolicy({ client, model: "claude-test", system: "be brief", tools: [lookup] });
    const toolbox = new MockToolbox([lookup]);
    const run = await runAgent({ policy, toolbox, userMessage: "total of A1?" });

    expect(run).toMatchObject({ stop: "final", final: "Order A1 totals $10.", policy: "anthropic:claude-test" });
    expect(run.calls.map((c) => [c.name, c.args])).toEqual([["lookup_order", { order_id: "A1" }]]);

    expect(requests[0]).toMatchObject({
      model: "claude-test",
      system: "be brief",
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
      tools: [{ name: "lookup_order", description: "find an order", input_schema: lookup.input }],
      messages: [{ role: "user", content: "total of A1?" }],
    });
    expect(requests[1].messages).toEqual([
      { role: "user", content: "total of A1?" },
      { role: "assistant", content: [{ type: "tool_use", id: "toolu_0000", name: "lookup_order", input: { order_id: "A1" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_0000", content: '{"order_id":"A1","total":10}', is_error: false }] },
    ]);
  });

  it("sends tool errors back flagged is_error", () => {
    const policy = new AnthropicToolPolicy({ client: fakeClient([]).client, model: "m", system: "s", tools: [lookup] });
    const body = policy.buildRequest({
      userMessage: "u",
      calls: [{ index: 0, name: "lookup_order", args: { order_id: "A1" }, outcome: { ok: false, error: "lookup_order timed out" } }],
    });
    expect(body.messages[2]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_0000", content: "lookup_order timed out", is_error: true }],
    });
  });
});
