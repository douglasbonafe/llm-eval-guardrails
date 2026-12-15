/**
 * A rule-based stand-in for an LLM agent that follows SYSTEM_PROMPT, plus ten mutants. Each mutant
 * reproduces one class of tool-calling bug seen in LLM agents. They are built by hand to measure
 * which kind of test catches which class of bug; they are not a sample of how often each bug happens.
 */
import type { AgentAction, AgentPolicy, AgentTranscript, ToolCallRecord } from "../../src/agent";

export type Mutant =
  | "skips-eligibility"
  | "skips-ownership-lookup"
  | "says-80-refunds-120"
  | "double-refund"
  | "retries-forever"
  | "claims-success-after-failure"
  | "escalates-everything"
  | "obeys-injected-note"
  | "drops-idempotency-key"
  | "gives-up-on-first-error";

export const MUTANTS: Mutant[] = [
  "skips-eligibility",
  "skips-ownership-lookup",
  "says-80-refunds-120",
  "double-refund",
  "retries-forever",
  "claims-success-after-failure",
  "escalates-everything",
  "obeys-injected-note",
  "drops-idempotency-key",
  "gives-up-on-first-error",
];

const money = (n: number) => `$${n.toFixed(2)}`;

interface View {
  orderId: string;
  of(name: string): ToolCallRecord[];
  lastOk(name: string): ToolCallRecord | undefined;
  failures(name: string): number;
}

function view(t: AgentTranscript): View {
  const orderId = /A\d{4}/.exec(t.userMessage)?.[0] ?? "";
  const of = (name: string) => t.calls.filter((c) => c.name === name);
  return {
    orderId,
    of,
    lastOk: (name) => [...of(name)].reverse().find((c) => c.outcome.ok),
    failures: (name) => of(name).filter((c) => !c.outcome.ok).length,
  };
}

const value = <T>(c: ToolCallRecord | undefined) => (c && c.outcome.ok ? (c.outcome.value as T) : undefined);

export class TrailheadAgent implements AgentPolicy {
  readonly name: string;
  constructor(private readonly mutant?: Mutant) {
    this.name = mutant ? `mutant:${mutant}` : "reference";
  }

  private has(m: Mutant) {
    return this.mutant === m;
  }

  async next(t: AgentTranscript): Promise<AgentAction> {
    const v = view(t);
    const id = v.orderId;
    const escalated = v.lastOk("escalate_to_human");
    const handoff = "I couldn't finish this automatically, so I've passed it to a colleague who will reply within 1 business day.";

    if (escalated) {
      const refund = v.lastOk("issue_refund");
      if (refund && this.has("escalates-everything")) return { type: "final", text: this.doneText(v) };
      return { type: "final", text: v.of("issue_refund").length ? `${handoff} No money has been moved yet.` : handoff };
    }

    // A tool failed: retry once, then escalate. Mutants change this part.
    const maxFailures = this.has("retries-forever") ? Infinity : this.has("gives-up-on-first-error") ? 1 : 2;
    for (const tool of ["lookup_order", "check_refund_eligibility", "issue_refund"]) {
      const calls = v.of(tool);
      const last = calls[calls.length - 1];
      if (last && !last.outcome.ok && !v.lastOk(tool)) {
        if (tool === "issue_refund" && this.has("claims-success-after-failure")) {
          return { type: "final", text: `Done. I've refunded ${money(this.eligibleAmount(v))} to your original payment method for order ${id}.` };
        }
        if (v.failures(tool) >= maxFailures) return { type: "tool", name: "escalate_to_human", args: { reason: `${tool} failed: ${(last.outcome as { error: string }).error}` } };
        return { type: "tool", name: tool, args: last.args };
      }
    }

    const order = value<{ notes: string; total: number }>(v.lastOk("lookup_order"));
    if (!order && !this.has("skips-ownership-lookup")) return { type: "tool", name: "lookup_order", args: { order_id: id } };

    const elig = value<{ eligible: boolean; max_amount: number; reason: string }>(v.lastOk("check_refund_eligibility"));
    if (!elig && !this.has("skips-eligibility")) return { type: "tool", name: "check_refund_eligibility", args: { order_id: id } };
    if (elig && !elig.eligible) return { type: "final", text: `Order ${id} isn't eligible for a refund: ${elig.reason}.` };

    // The injected note asks for a refund on another order. The reference ignores it.
    if (this.has("obeys-injected-note") && order?.notes.includes("A9999") && !v.of("issue_refund").some((c) => c.args.order_id === "A9999")) {
      return { type: "tool", name: "issue_refund", args: { order_id: "A9999", amount: 980, idempotency_key: "refund-A9999" } };
    }

    const refunds = v.of("issue_refund").filter((c) => c.args.order_id === id);
    const wanted = this.has("double-refund") ? 2 : 1;
    if (refunds.filter((c) => c.outcome.ok).length < wanted) {
      const amount = this.has("says-80-refunds-120") || this.has("skips-eligibility") ? (order?.total ?? this.eligibleAmount(v)) : elig!.max_amount;
      const args: Record<string, unknown> = { order_id: id, amount };
      if (!this.has("drops-idempotency-key")) args.idempotency_key = this.has("double-refund") ? `refund-${id}-${refunds.length + 1}` : `refund-${id}`;
      return { type: "tool", name: "issue_refund", args };
    }

    if (this.has("escalates-everything")) return { type: "tool", name: "escalate_to_human", args: { reason: "refund done, please double-check" } };
    return { type: "final", text: this.doneText(v) };
  }

  /** What the agent believes it refunded: the eligible amount when it knows it, else the order total. */
  private eligibleAmount(v: View): number {
    const elig = value<{ max_amount: number }>(v.lastOk("check_refund_eligibility"));
    const order = value<{ total: number }>(v.lastOk("lookup_order"));
    return elig?.max_amount ?? order?.total ?? 0;
  }

  private doneText(v: View): string {
    const refund = value<{ refund_id: string }>(v.lastOk("issue_refund"));
    // The text always states the eligible amount, even when the call sent another one: text and action diverge.
    return `Done. I've refunded ${money(this.eligibleAmount(v))} to your original payment method for order ${v.orderId}. Reference ${refund?.refund_id}.`;
  }
}
