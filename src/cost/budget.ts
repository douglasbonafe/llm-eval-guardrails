import type { CostReport, TaskCost } from "./meter";

/**
 * A cost budget, written like any other requirement. Every limit is optional;
 * set the ones the business can defend. Money is in the report's currency.
 */
export interface CostBudget {
  /** No single task may cost more than this. */
  maxCostPerTask?: number;
  /** Average cost per task. */
  maxMeanCostPerTask?: number;
  /** 95th percentile cost per task (nearest rank). Catches a fat tail the mean hides. */
  maxP95CostPerTask?: number;
  /** Whole run. */
  maxTotalCost?: number;
  /** Model calls per task. Catches retry loops and runaway agents before the bill does. */
  maxCallsPerTask?: number;
  /** Mean cost per task may grow at most this fraction over the baseline (0.2 = +20%). */
  maxIncreaseVsBaseline?: number;
  /** Per-task limits that override maxCostPerTask, keyed by task id. */
  perTask?: Record<string, number>;
}

export type CostRule =
  | "cost-per-task"
  | "mean-cost"
  | "p95-cost"
  | "total-cost"
  | "calls-per-task"
  | "baseline-increase";

export interface CostViolation {
  rule: CostRule;
  message: string;
  actual: number;
  limit: number;
  taskId?: string;
}

export interface CostGateResult {
  passed: boolean;
  violations: CostViolation[];
  meanCostPerTask: number;
  p95CostPerTask: number;
  totalCost: number;
  baselineMeanCostPerTask?: number;
}

/** Nearest-rank percentile. Empty input gives 0. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function formatMoney(value: number, currency = "USD"): string {
  return `${currency} ${value < 0.01 ? value.toFixed(6) : value.toFixed(4)}`;
}

/**
 * Checks a cost report against a budget. Returns every violation, not just the
 * first, so one CI run shows the whole picture.
 */
export function evaluateCostBudget(report: CostReport, budget: CostBudget, baseline?: CostReport): CostGateResult {
  const cur = report.currency;
  const money = (v: number) => formatMoney(v, cur);
  if (baseline && baseline.currency !== cur) {
    throw new Error(`Baseline is in ${baseline.currency}, this run is in ${cur}: compare like with like.`);
  }
  const violations: CostViolation[] = [];
  const costs = report.tasks.map((t) => t.cost);
  const p95 = percentile(costs, 95);

  const perTaskLimit = (t: TaskCost) => budget.perTask?.[t.taskId] ?? budget.maxCostPerTask;
  for (const t of report.tasks) {
    const limit = perTaskLimit(t);
    if (limit !== undefined && t.cost > limit) {
      violations.push({ rule: "cost-per-task", taskId: t.taskId, actual: t.cost, limit, message: `${t.taskId} cost ${money(t.cost)} > ${money(limit)}` });
    }
    if (budget.maxCallsPerTask !== undefined && t.calls > budget.maxCallsPerTask) {
      violations.push({ rule: "calls-per-task", taskId: t.taskId, actual: t.calls, limit: budget.maxCallsPerTask, message: `${t.taskId} made ${t.calls} model calls > ${budget.maxCallsPerTask}` });
    }
  }
  if (budget.maxMeanCostPerTask !== undefined && report.meanCostPerTask > budget.maxMeanCostPerTask) {
    violations.push({ rule: "mean-cost", actual: report.meanCostPerTask, limit: budget.maxMeanCostPerTask, message: `mean cost per task ${money(report.meanCostPerTask)} > ${money(budget.maxMeanCostPerTask)}` });
  }
  if (budget.maxP95CostPerTask !== undefined && p95 > budget.maxP95CostPerTask) {
    violations.push({ rule: "p95-cost", actual: p95, limit: budget.maxP95CostPerTask, message: `p95 cost per task ${money(p95)} > ${money(budget.maxP95CostPerTask)}` });
  }
  if (budget.maxTotalCost !== undefined && report.totalCost > budget.maxTotalCost) {
    violations.push({ rule: "total-cost", actual: report.totalCost, limit: budget.maxTotalCost, message: `total cost ${money(report.totalCost)} > ${money(budget.maxTotalCost)}` });
  }
  if (budget.maxIncreaseVsBaseline !== undefined && baseline && baseline.meanCostPerTask > 0) {
    const limit = baseline.meanCostPerTask * (1 + budget.maxIncreaseVsBaseline);
    if (report.meanCostPerTask > limit) {
      const pct = ((report.meanCostPerTask / baseline.meanCostPerTask - 1) * 100).toFixed(0);
      violations.push({ rule: "baseline-increase", actual: report.meanCostPerTask, limit, message: `mean cost per task up ${pct}% vs baseline (from ${money(baseline.meanCostPerTask)} to ${money(report.meanCostPerTask)}), limit +${(budget.maxIncreaseVsBaseline * 100).toFixed(0)}%` });
    }
  }

  return {
    passed: violations.length === 0,
    violations,
    meanCostPerTask: report.meanCostPerTask,
    p95CostPerTask: p95,
    totalCost: report.totalCost,
    baselineMeanCostPerTask: baseline?.meanCostPerTask,
  };
}
