/**
 * Runs examples/suite.ts, prints the report and one trace per case, and exits 1 if any case fails.
 *   npm run eval
 */
import { EvalRunner, renderConsoleReport } from "../src";
import suite from "./suite";

async function main() {
  const runner = new EvalRunner({ llm: suite.llm, embeddings: suite.embeddings });
  const run = await runner.run(suite.cases);
  console.log(renderConsoleReport(run));

  // Every case has a trace that links the prompt, the retrieved context and the response.
  console.log("\nTraces:");
  for (const t of runner.traces.all()) {
    console.log(`  ${t.traceId}  case=${t.caseId}  context=${t.context?.length ?? 0} chunk(s)  response=${JSON.stringify(t.response)}`);
  }
  process.exit(run.failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
