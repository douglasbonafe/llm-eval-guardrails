/**
 * Example suite written in code rather than JSONL: five checks on the Trailhead Gear
 * support assistant, one per assertion family. It runs offline against a mock model
 * whose answers are fixed below.
 *
 *   npm run eval                                   # print the report
 *   npm run gate -- --suite examples/suite.ts      # same cases through the quality gate
 *
 * To grade a real model, remove the `llm` export and set LLM_PROVIDER and a key in .env.
 */
import {
  MockLLMProvider,
  LocalEmbeddingProvider,
  exactMatch,
  contains,
  jsonSchema,
  semanticSimilarity,
  grounded,
  z,
  type EvalCase,
} from "../src";

const ORDER_STATUS = "Order TH-20418 shipped on May 6 by UPS. Is it delivered yet? Answer only Yes or No.";
const GREETING = "Greet the customer Ana, who just opened a chat about a late order.";
const TRIAGE = "Return JSON only with order_id and category (billing|shipping|product) for: 'TH-20391 charged twice'.";
const POLICY = "Explain the 30-day return policy in one sentence.";
const WARRANTY = "How long is the warranty on the Ridgeline backpack?";

// The mock "model": prompt -> answer. Swapping it for a real provider changes nothing else.
const answers: Record<string, string> = {
  [ORDER_STATUS]: "No",
  [GREETING]: "Hi Ana, sorry your order is late. Let me check where it is for you.",
  [TRIAGE]: '{"order_id":"TH-20391","category":"billing"}',
  [POLICY]: "You can return unused items within 30 days of delivery for a full refund.",
  [WARRANTY]: "The Ridgeline backpack has a 2-year warranty covering zippers, seams and buckles.",
};

export const llm = new MockLLMProvider(answers);
export const embeddings = new LocalEmbeddingProvider();

const user = (content: string) => [{ role: "user" as const, content }];

export const cases: EvalCase[] = [
  { id: "order-not-delivered", input: user(ORDER_STATUS), assertions: [exactMatch("No", { caseInsensitive: true })], tags: ["text"] },
  { id: "greeting-names-customer", input: user(GREETING), assertions: [contains(["Ana", "late"], { caseInsensitive: true })], tags: ["text"] },
  {
    id: "triage-json",
    input: user(TRIAGE),
    assertions: [jsonSchema(z.object({ order_id: z.string().regex(/^TH-\d{5}$/), category: z.enum(["billing", "shipping", "product"]) }))],
    tags: ["structured"],
  },
  {
    id: "return-policy-paraphrase",
    input: user(POLICY),
    assertions: [semanticSimilarity("Unused items can be returned within 30 days of delivery for a full refund.", { threshold: 0.6 })],
    tags: ["semantic"],
  },
  {
    id: "warranty-grounded",
    input: user(WARRANTY),
    context: [
      "The Ridgeline backpack has a 2-year warranty covering zippers, seams and buckles.",
      "The warranty does not cover damage from accidents or normal wear.",
    ],
    assertions: [grounded({ threshold: 0.7, claimSupportThreshold: 0.4 })],
    tags: ["rag"],
  },
];

export default { cases, llm, embeddings };
