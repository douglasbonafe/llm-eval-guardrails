import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const ROOT = new URL("..", import.meta.url).pathname;
export const MODULES = ["refund", "shipping", "coupon"] as const;
export type ModuleName = (typeof MODULES)[number];

export interface Mutant {
  id: string;
  bug: string;
  find: string;
  replace: string;
}

export function read(module: ModuleName, file: string): string {
  return readFileSync(join(ROOT, "modules", module, file), "utf8");
}

export function mutants(module: ModuleName): Mutant[] {
  return JSON.parse(read(module, "mutants.json")) as Mutant[];
}

/** Apply one mutant. Fails loudly if the target text is missing or ambiguous. */
export function applyMutant(source: string, m: Mutant): string {
  const first = source.indexOf(m.find);
  if (first === -1) throw new Error(`mutant ${m.id}: target text not found`);
  if (source.indexOf(m.find, first + 1) !== -1) throw new Error(`mutant ${m.id}: target text is ambiguous`);
  return source.slice(0, first) + m.replace + source.slice(first + m.find.length);
}

/** The "buggy build": every seeded bug of a module applied at once. */
export function buggyBuild(module: ModuleName): string {
  return mutants(module).reduce(applyMutant, read(module, "impl.ts"));
}

export function suiteDir(name: string): string {
  const dir = join(ROOT, "suites", name);
  if (!existsSync(dir)) throw new Error(`no suite at ${dir}`);
  return dir;
}
