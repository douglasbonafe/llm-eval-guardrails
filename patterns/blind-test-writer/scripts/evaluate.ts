/**
 * Seeded-bug evaluation. For every suite in suites/<name>/<module>.test.ts:
 *   1. run it against the correct implementation
 *   2. run it against each seeded bug, one bug at a time
 * A bug counts as caught when at least one test that passes on the correct
 * implementation fails on the buggy one. Tests that fail on the correct
 * implementation are reported as false alarms and never count as catches.
 *
 * usage: tsx scripts/evaluate.ts [--suite name ...] [--json out.json] [--strict]
 * --strict exits 1 if any suite fails on correct code or misses a seeded bug.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { MODULES, ROOT, applyMutant, buggyBuild, mutants, read, type ModuleName } from "./lib.js";

interface Variant { id: string; module: ModuleName | null; bug: string; source?: string }
type TestStatus = Map<string, boolean>; // full test name -> passed

const args = process.argv.slice(2);
const pick = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const suites = pick("--suite").length ? pick("--suite") : readdirSync(join(ROOT, "suites")).filter((d) => !d.startsWith(".") && d !== "accepted");
const jsonOut = pick("--json")[0];

const variants: Variant[] = [{ id: "correct", module: null, bug: "none" }];
for (const m of MODULES) for (const mu of mutants(m)) variants.push({ id: mu.id, module: m, bug: mu.bug, source: applyMutant(read(m, "impl.ts"), mu) });
// The build the developer actually shipped: every bug of a module at once. Not counted as a bug, used for "is the gate red?".
const shipped: Variant[] = MODULES.map((m) => ({ id: `shipped-${m}`, module: m, bug: "all seeded bugs", source: buggyBuild(m) }));

const WORK = join(ROOT, ".work");
rmSync(WORK, { recursive: true, force: true });

function runVariant(v: Variant): Map<string, TestStatus> {
  const dir = join(WORK, v.id);
  mkdirSync(join(dir, "src"), { recursive: true });
  for (const m of MODULES) {
    writeFileSync(join(dir, "src", `${m}.types.ts`), read(m, "types.ts").replace(/\/\*\* Implemented[^\n]*\n[^\n]*\n?/, ""));
    writeFileSync(join(dir, "src", `${m}.ts`), v.module === m ? v.source! : read(m, "impl.ts"));
  }
  for (const s of suites) cpSync(join(ROOT, "suites", s), join(dir, "tests", s), { recursive: true });
  writeFileSync(join(dir, "vitest.config.ts"), `export default { test: { include: ["tests/**/*.test.ts"], testTimeout: 5000 } };\n`);
  const out = join(dir, "report.json");
  spawnSync(join(ROOT, "node_modules/.bin/vitest"), ["run", "--root", dir, "--reporter=json", `--outputFile=${out}`], { stdio: "ignore" });
  const report = JSON.parse(readFileSync(out, "utf8"));
  const byFile = new Map<string, TestStatus>();
  for (const f of report.testResults) {
    const key = f.name.slice(f.name.indexOf("/tests/") + 7); // "<suite>/<module>.test.ts"
    const status: TestStatus = new Map();
    for (const t of f.assertionResults) status.set(t.fullName, t.status === "passed");
    if (f.assertionResults.length === 0) status.set("<file failed to load>", false);
    byFile.set(key, status);
  }
  return byFile;
}

const results = new Map([...variants, ...shipped].map((v) => [v.id, runVariant(v)]));
const baseline = results.get("correct")!;

interface Row { suite: string; module: ModuleName; tests: number; falseAlarms: string[]; caught: string[]; missed: string[]; redOnShipped: boolean }
const rows: Row[] = [];
for (const s of suites) {
  for (const m of MODULES) {
    const key = `${s}/${m}.test.ts`;
    if (!existsSync(join(ROOT, "suites", key))) continue;
    const base = baseline.get(key) ?? new Map();
    const goodTests = [...base].filter(([, ok]) => ok).map(([n]) => n);
    const shippedStatus = results.get(`shipped-${m}`)!.get(key) ?? new Map();
    const row: Row = { suite: s, module: m, tests: base.size, falseAlarms: [...base].filter(([, ok]) => !ok).map(([n]) => n), caught: [], missed: [], redOnShipped: [...shippedStatus.values()].some((ok) => !ok) };
    for (const v of variants.filter((x) => x.module === m)) {
      const st = results.get(v.id)!.get(key) ?? new Map();
      const killed = goodTests.some((n) => st.get(n) === false) || st.has("<file failed to load>");
      (killed ? row.caught : row.missed).push(v.id);
    }
    rows.push(row);
  }
}

console.log("| suite | module | tests | fail on correct code | bugs caught | red on shipped build | missed |");
console.log("|---|---|---|---|---|---|---|");
for (const r of rows) {
  console.log(`| ${r.suite} | ${r.module} | ${r.tests} | ${r.falseAlarms.length} | ${r.caught.length}/${r.caught.length + r.missed.length} | ${r.redOnShipped ? "yes" : "NO"} | ${r.missed.join(", ") || "-"} |`);
}
const bySuite = new Map<string, { caught: number; total: number; fa: number; tests: number }>();
for (const r of rows) {
  const a = bySuite.get(r.suite) ?? { caught: 0, total: 0, fa: 0, tests: 0 };
  a.caught += r.caught.length; a.total += r.caught.length + r.missed.length; a.fa += r.falseAlarms.length; a.tests += r.tests;
  bySuite.set(r.suite, a);
}
console.log("\n| suite | tests | fail on correct code | bugs caught |");
console.log("|---|---|---|---|");
for (const [s, a] of bySuite) console.log(`| ${s} | ${a.tests} | ${a.fa} | ${a.caught}/${a.total} (${((100 * a.caught) / a.total).toFixed(0)}%) |`);

if (jsonOut) mkdirSync(join(jsonOut, ".."), { recursive: true });
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ suites, variants: variants.map(({ source, ...v }) => v), rows }, null, 2));

if (args.includes("--strict") && rows.some((r) => r.falseAlarms.length > 0 || r.missed.length > 0)) {
  console.error("\nstrict: a suite failed on correct code or missed a seeded bug");
  process.exit(1);
}
