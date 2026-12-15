/**
 * npm run eval:agent
 * Prints which kind of check catches which agent bug, and exits 1 unless the reference agent passes
 * every check and the full kit catches every mutant.
 */
import { mutationMatrix } from "./mutation-matrix";

async function main() {
  const m = await mutationMatrix();
  const ref = m.reference.outcomes.filter((o) => o.answerFailures.length + o.trajectoryFailures.length > 0);
  console.log(`Reference agent: ${m.reference.outcomes.length - ref.length}/${m.reference.outcomes.length} scenarios pass every check`);
  for (const o of ref) console.log(`  FAIL ${o.scenario}: ${[...o.answerFailures, ...o.trajectoryFailures].join("; ")}`);

  const mark = (b: boolean) => (b ? "caught" : "missed");
  console.log("\nMutant                          L1 answer/happy  L2 +faults  L3 +trajectory");
  for (const r of m.rows) {
    console.log(`${r.agent.replace("mutant:", "").padEnd(32)}${mark(r.L1).padEnd(17)}${mark(r.L2).padEnd(12)}${mark(r.L3)}`);
  }
  console.log(`\nCaught: L1 ${m.caught.L1}/${m.total}  L2 ${m.caught.L2}/${m.total}  L3 ${m.caught.L3}/${m.total}`);
  console.log(`${m.runs} agent runs, ${m.checks} checks per agent, ${m.elapsedMs.toFixed(0)} ms`);

  if (process.argv.includes("--evidence")) {
    console.log("\nEvidence (first failing check per scenario):");
    for (const r of m.rows) {
      console.log(`  ${r.agent}`);
      for (const e of r.evidence) console.log(`    ${e}`);
    }
  }
  process.exit(ref.length === 0 && m.caught.L3 === m.total ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
