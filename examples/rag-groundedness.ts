/**
 * RAG example on the store's policy pages: index them in a vector store, retrieve the
 * top 2 chunks for a customer question, and check two candidate answers against them.
 * Runs offline (memory store + local embeddings + mock model) and exits 1 if the
 * grounded answer fails or the off-topic answer passes.
 *   npm run eval:rag
 */
import {
  MemoryVectorStore,
  LocalEmbeddingProvider,
  MockLLMProvider,
  EvalRunner,
  grounded,
  renderConsoleReport,
  type VectorDocument,
} from "../src";

const POLICY_PAGES = [
  "Standard shipping arrives in 5 to 7 business days and is free on orders over $75.",
  "Expedited shipping arrives in 2 business days and costs $14.95.",
  "Unused items can be returned within 30 days of delivery for a full refund.",
  "The Ridgeline backpack has a 2-year warranty covering zippers, seams and buckles.",
  "Gift cards cannot be redeemed for cash.",
];

async function main() {
  const embeddings = new LocalEmbeddingProvider();
  const store = new MemoryVectorStore();
  const vectors = await embeddings.embed(POLICY_PAGES);
  const docs: VectorDocument[] = POLICY_PAGES.map((text, i) => ({ id: `policy-${i}`, text, embedding: vectors[i] }));
  await store.upsert(docs);

  const question = "How much does expedited shipping cost and how fast is it?";
  const hits = await store.search(await embeddings.embedOne(question), 2);
  const context = hits.map((h) => h.text);
  console.log(`Question: ${question}\nRetrieved:`);
  hits.forEach((h) => console.log(`  [${h.score.toFixed(3)}] ${h.text}`));

  // The local embeddings measure word overlap, so this check catches an answer that drifts
  // off the retrieved pages. A same-topic wrong number ("arrives in 5 business days") needs a
  // key-fact assertion or real embeddings; see the README.
  const candidates = [
    { label: "grounded", expectPass: true, answer: "Expedited shipping costs $14.95 and arrives in 2 business days." },
    { label: "off-topic", expectPass: false, answer: "Our flagship store in Denver hosts a free bike-repair clinic every Saturday." },
  ];

  let ok = true;
  for (const c of candidates) {
    const run = await new EvalRunner({ llm: new MockLLMProvider(c.answer), embeddings }).run([
      { id: `expedited-${c.label}`, input: [{ role: "user", content: question }], context, assertions: [grounded({ threshold: 0.7, claimSupportThreshold: 0.4 })] },
    ]);
    console.log(renderConsoleReport(run));
    if (run.cases[0].passed !== c.expectPass) {
      ok = false;
      console.error(`Unexpected: the ${c.label} answer ${run.cases[0].passed ? "passed" : "failed"}.`);
    }
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
