/**
 * The lock: acceptance tests written from the spec are hashed into
 * acceptance.lock.json. CI runs `verify`; if a test file changed and the lock
 * was not updated in the same reviewed change, the build fails. Pair it with a
 * CODEOWNERS rule so only QA (or whoever owns the spec) can approve lock changes.
 * The implementer, human or agent, makes the tests pass. It does not edit them.
 *
 * usage: tsx scripts/lock-tests.ts write|verify [dir=suites/accepted]
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ROOT } from "./lib.js";

const [mode = "verify", dirArg = "suites/accepted"] = process.argv.slice(2);
const dir = join(ROOT, dirArg);
const lockPath = join(ROOT, "acceptance.lock.json");

function hashes(): Record<string, string> {
  if (!existsSync(dir)) throw new Error(`no test dir at ${dirArg}`);
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir, { recursive: true }) as string[]) {
    if (!f.endsWith(".test.ts")) continue;
    const p = join(dir, f);
    out[relative(ROOT, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
  }
  return out;
}

if (mode === "write") {
  writeFileSync(lockPath, JSON.stringify(hashes(), null, 2) + "\n");
  console.log(`locked ${Object.keys(hashes()).length} test files`);
} else {
  const want: Record<string, string> = JSON.parse(readFileSync(lockPath, "utf8"));
  const have = hashes();
  const problems = [
    ...Object.keys(want).filter((f) => !(f in have)).map((f) => `deleted: ${f}`),
    ...Object.keys(have).filter((f) => !(f in want)).map((f) => `not locked: ${f}`),
    ...Object.keys(want).filter((f) => f in have && have[f] !== want[f]).map((f) => `changed: ${f}`),
  ];
  if (problems.length) {
    console.error("acceptance tests changed without a lock update:\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log(`acceptance lock OK (${Object.keys(want).length} files)`);
}
