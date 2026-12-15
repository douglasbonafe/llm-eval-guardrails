/**
 * Build the exact context a test-writing agent receives.
 *
 *   blind   : spec + public types. No implementation. This is the pattern.
 *   sighted : spec + public types + the implementation as the developer wrote it
 *             (with its bugs). Control 1: same spec, but the agent also reads the code.
 *   code    : public types + the implementation, no spec. Control 2: "generate
 *             tests for this file", what most teams do today.
 *
 * Writes packs/<condition>/<module>.md and fails if a blind pack leaks code.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODULES, ROOT, buggyBuild, read, type ModuleName } from "./lib.js";

type Condition = "blind" | "sighted" | "code";

export function buildPack(module: ModuleName, condition: Condition): string {
  const parts = [
    `# Module: ${module}`,
    `Import path from your test file: \`../../src/${module}\` (it exports the function and all types below).`,
    ...(condition === "code" ? [] : ["## Spec", read(module, "spec.md")]),
    `## Public types (src/${module}.types.ts)`,
    "```ts\n" + read(module, "types.ts") + "```",
  ];
  if (condition !== "blind") {
    parts.push(`## Implementation (src/${module}.ts)`, "```ts\n" + buggyBuild(module) + "```");
  }
  const pack = parts.join("\n\n");
  if (condition === "blind") assertNoImplementation(module, pack);
  return pack;
}

/** The isolation check: no line of the implementation may appear in a blind pack. */
export function assertNoImplementation(module: ModuleName, pack: string): void {
  const implLines = read(module, "impl.ts")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 25 && !l.startsWith("import") && !l.startsWith("export type"));
  const leaked = implLines.filter((l) => pack.includes(l));
  if (leaked.length > 0) throw new Error(`blind pack for ${module} leaks implementation:\n${leaked.join("\n")}`);
}

if (process.argv[1]?.endsWith("pack-context.ts")) {
  const condition = (process.argv[2] ?? "blind") as Condition;
  if (!["blind", "sighted", "code"].includes(condition)) throw new Error("usage: pack-context.ts blind|sighted|code");
  const dir = join(ROOT, "packs", condition);
  mkdirSync(dir, { recursive: true });
  for (const m of MODULES) {
    writeFileSync(join(dir, `${m}.md`), buildPack(m, condition));
    console.log(`packs/${condition}/${m}.md`);
  }
}
