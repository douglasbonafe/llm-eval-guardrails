import type { CompletionOptions, CompletionResult, LLMProvider } from "../types";
import { costOf, priceOf, type PriceTable, type TokenUsage } from "./pricing";
import { estimateInputTokens, estimateTokens } from "./tokens";

/** One metered model call. */
export interface MeteredCall {
  taskId: string;
  model: string;
  usage: TokenUsage;
  /** "provider" when the API reported usage, "estimate" when it was counted offline. */
  usageSource: "provider" | "estimate";
  cost: number;
}

/** Cost of one task: every model call made while doing it. */
export interface TaskCost {
  taskId: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  /** True when at least one call's usage was estimated, not reported. */
  estimated: boolean;
}

export interface CostReport {
  currency: string;
  /** Where the prices came from and when, copied from the price table. */
  priceSource: string;
  priceDate: string;
  tasks: TaskCost[];
  totalCost: number;
  meanCostPerTask: number;
}

export interface CostMeterOptions {
  inner: LLMProvider;
  prices: PriceTable;
  /**
   * Model to price calls against when the request names none. Required for
   * replayed or mocked runs, whose provider reports no real model.
   */
  model: string;
  /** Task id for calls that carry no caseId. */
  defaultTaskId?: string;
}

/**
 * Wraps any provider and records what each call costs, grouped by task (the
 * caseId on the request). A task is the unit the business pays for, such as one
 * support ticket answered, so cost is reported per task, not per call: retries,
 * self-checks and agent steps all add up under the same task.
 */
export class CostMeter implements LLMProvider {
  readonly name: string;
  readonly calls: MeteredCall[] = [];
  private readonly inner: LLMProvider;
  private readonly prices: PriceTable;
  private readonly model: string;
  private readonly defaultTaskId: string;

  constructor(opts: CostMeterOptions) {
    this.inner = opts.inner;
    this.prices = opts.prices;
    this.model = opts.model;
    this.defaultTaskId = opts.defaultTaskId ?? "(untracked)";
    this.name = `cost-meter(${opts.inner.name})`;
    priceOf(this.prices, this.model); // fail at construction, not mid-run
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const res = await this.inner.complete(options);
    const model = options.model ?? this.model;
    const reported = res.usage;
    const hasUsage = typeof reported?.promptTokens === "number" && typeof reported?.completionTokens === "number";
    const usage: TokenUsage = hasUsage
      ? { inputTokens: reported!.promptTokens!, outputTokens: reported!.completionTokens! }
      : { inputTokens: estimateInputTokens(options.messages), outputTokens: estimateTokens(res.text) };
    this.calls.push({
      taskId: options.caseId ?? this.defaultTaskId,
      model,
      usage,
      usageSource: hasUsage ? "provider" : "estimate",
      cost: costOf(usage, priceOf(this.prices, model)),
    });
    return res;
  }

  report(): CostReport {
    const byTask = new Map<string, TaskCost>();
    for (const c of this.calls) {
      const t = byTask.get(c.taskId) ?? { taskId: c.taskId, calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, estimated: false };
      t.calls += 1;
      t.inputTokens += c.usage.inputTokens + (c.usage.cacheReadTokens ?? 0);
      t.outputTokens += c.usage.outputTokens;
      t.cost += c.cost;
      t.estimated ||= c.usageSource === "estimate";
      byTask.set(c.taskId, t);
    }
    const tasks = [...byTask.values()];
    const totalCost = tasks.reduce((s, t) => s + t.cost, 0);
    return {
      currency: this.prices.currency,
      priceSource: this.prices.source,
      priceDate: this.prices.retrievedAt,
      tasks,
      totalCost,
      meanCostPerTask: tasks.length === 0 ? 0 : totalCost / tasks.length,
    };
  }
}
