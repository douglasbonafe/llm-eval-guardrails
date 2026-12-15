/**
 * Simulated days of Trailhead Assist traffic through the online monitor.
 * At hour 12 a deploy breaks 2 of the 6 RAG answers and nothing else.
 *
 * Prints one day in detail (seed 7), then repeats the day with 40 seeds and
 * reports how long the RAG segment took to page. Exits 1 if any run pages before
 * the deploy, or any run fails to page on the RAG segment within 8 hours.
 *   npm run monitor:replay
 */
import { evaluationEvent, toOtelAttributes } from "../src";
import { runProductionReplay } from "./lib/production-replay";

const SEEDS = 40;
const MAX_MINUTES = 8 * 60;

async function main() {
  const r = await runProductionReplay({ seed: 7 });
  const c = r.counters;
  console.log(`Seed 7: requests ${r.requests}  sampled ${c.sampled} (${c.forced} forced: errors)  failed ${c.failed}`);
  for (const a of r.alerts) {
    console.log(
      `  ALERT ${a.scope}  +${a.minutesAfterChange} min after deploy (${a.requestsAfterChange} requests)  ` +
        `change estimated at +${Math.round((a.sinceChange.estimatedStartMs - r.changeAtMs) / 60_000)} min, ` +
        `fail rate since then ${(a.sinceChange.failRate * 100).toFixed(1)}% of ${a.sinceChange.evaluations} evals  ` +
        `prompt versions ${a.promptVersions.join(",")}  examples ${a.exampleTraceIds.slice(0, 3).join(" ")}`,
    );
  }
  console.log("\nSpan attributes (OpenTelemetry GenAI names):");
  console.log(toOtelAttributes(r.firstSpan));
  console.log("Evaluation event:");
  console.log(evaluationEvent(r.firstSpan, { name: "trailhead.case-assertions", passed: true, score: 1 }, r.firstSpan.startTimeMs));

  const minutes: number[] = [];
  const badServed: number[] = [];
  let early = 0;
  let evaluations = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const run = await runProductionReplay({ seed });
    early += run.alerts.filter((a) => a.minutesAfterChange < 0).length;
    evaluations += run.counters.scored;
    const first = run.alerts.find((a) => a.scope === "segment:rag" && a.minutesAfterChange >= 0);
    const m = first ? first.minutesAfterChange : Infinity;
    minutes.push(m);
    // Failing RAG answers served before the page: 1/3 of RAG traffic is broken after the deploy.
    if (first) badServed.push(Math.round(((first.requestsAfterChange * 6) / 28) * (2 / 6)));
  }
  minutes.sort((a, b) => a - b);
  badServed.sort((a, b) => a - b);
  const q = (xs: number[], p: number) => xs[Math.floor(p * (xs.length - 1))];
  console.log(
    `\n${SEEDS} simulated days: alerts before the deploy ${early}; RAG segment paged after ` +
      `min ${minutes[0]} / median ${q(minutes, 0.5)} / p90 ${q(minutes, 0.9)} / max ${minutes[minutes.length - 1]} minutes; ` +
      `about ${q(badServed, 0.5)} failing RAG answers served before the median page; ` +
      `${Math.round(evaluations / SEEDS)} evaluations per day.`,
  );

  if (early > 0) {
    console.error(`FAIL: ${early} alert(s) before the deploy`);
    process.exit(1);
  }
  if (minutes[minutes.length - 1] > MAX_MINUTES) {
    console.error(`FAIL: at least one run took more than ${MAX_MINUTES} minutes to page on the RAG segment`);
    process.exit(1);
  }
  console.log("OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
