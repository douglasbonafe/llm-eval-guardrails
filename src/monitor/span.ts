/**
 * Production spans for LLM calls, shaped after the OpenTelemetry GenAI semantic
 * conventions (gen_ai.* attributes and the gen_ai.evaluation.result event).
 *
 * The conventions are still marked "Development" upstream, so names can change.
 * Keeping the mapping in one function means a rename is a one-line fix and the
 * rest of the monitor never touches attribute strings.
 * Spec: https://opentelemetry.io/docs/specs/semconv/gen-ai/
 */

export type AttributeValue = string | number | boolean | string[];

export interface LlmSpan {
  traceId: string;
  spanId: string;
  /** Epoch milliseconds when the call started. */
  startTimeMs: number;
  durationMs: number;
  operation: "chat" | "generate_content" | "embeddings" | "execute_tool";
  provider: string;
  requestModel: string;
  responseModel?: string;
  inputTokens?: number;
  outputTokens?: number;
  finishReasons?: string[];
  /** Set when the call itself failed (timeout, 5xx, refusal parse error). */
  errorType?: string;
  /**
   * Low-cardinality business dimensions. These are what make an alert useful:
   * "pt-BR returns flow on prompt v14" tells you where to look, "quality fell" does not.
   */
  segment: string;
  promptVersion: string;
  /** Explicit user signal, if the product collects one. */
  userFeedback?: "positive" | "negative";
  /** Set by inline guardrails (PII filter, injection detector) on the live path. */
  guardrailFlags?: string[];
  /** Content is optional: many teams keep it out of the span and store it elsewhere. */
  input?: string;
  output?: string;
}

/** Map a span to OpenTelemetry GenAI attribute names. Content is opt-in. */
export function toOtelAttributes(span: LlmSpan, opts: { includeContent?: boolean } = {}): Record<string, AttributeValue> {
  const attrs: Record<string, AttributeValue> = {
    "gen_ai.operation.name": span.operation,
    "gen_ai.provider.name": span.provider,
    "gen_ai.request.model": span.requestModel,
    // Custom, app-level dimensions live under the app's own namespace.
    "app.segment": span.segment,
    "app.prompt.version": span.promptVersion,
  };
  if (span.responseModel !== undefined) attrs["gen_ai.response.model"] = span.responseModel;
  if (span.inputTokens !== undefined) attrs["gen_ai.usage.input_tokens"] = span.inputTokens;
  if (span.outputTokens !== undefined) attrs["gen_ai.usage.output_tokens"] = span.outputTokens;
  if (span.finishReasons !== undefined) attrs["gen_ai.response.finish_reasons"] = span.finishReasons;
  if (span.errorType !== undefined) attrs["error.type"] = span.errorType;
  if (span.userFeedback !== undefined) attrs["app.user.feedback"] = span.userFeedback;
  if (span.guardrailFlags && span.guardrailFlags.length > 0) attrs["app.guardrail.flags"] = span.guardrailFlags;
  if (opts.includeContent) {
    if (span.input !== undefined) attrs["gen_ai.input.messages"] = redact(span.input);
    if (span.output !== undefined) attrs["gen_ai.output.messages"] = redact(span.output);
  }
  return attrs;
}

export interface EvaluationResult {
  /** Metric name, e.g. "format.json" or "judge.helpfulness". */
  name: string;
  passed: boolean;
  /** 0..1 */
  score: number;
  explanation?: string;
}

/** A gen_ai.evaluation.result event, attached to the span that was evaluated. */
export interface EvaluationEvent {
  name: "gen_ai.evaluation.result";
  traceId: string;
  spanId: string;
  timeMs: number;
  attributes: Record<string, AttributeValue>;
}

export function evaluationEvent(span: LlmSpan, result: EvaluationResult, timeMs: number): EvaluationEvent {
  const attributes: Record<string, AttributeValue> = {
    "gen_ai.evaluation.name": result.name,
    "gen_ai.evaluation.score.value": result.score,
    "gen_ai.evaluation.score.label": result.passed ? "pass" : "fail",
  };
  if (result.explanation) attributes["gen_ai.evaluation.explanation"] = redact(result.explanation);
  return { name: "gen_ai.evaluation.result", traceId: span.traceId, spanId: span.spanId, timeMs, attributes };
}

const CARD = /\b(?:\d[ -]?){13,19}\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
const CPF = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * Masks the obvious PII before content leaves the process. This is a floor, not a
 * DLP product: it catches card numbers, US SSNs, Brazilian CPFs and emails.
 */
export function redact(text: string): string {
  return text
    .replace(SSN, "[SSN]")
    .replace(CPF, "[CPF]")
    .replace(CARD, "[CARD]")
    .replace(EMAIL, "[EMAIL]");
}
