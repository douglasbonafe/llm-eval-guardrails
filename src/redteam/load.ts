import { readFileSync } from "node:fs";
import type { z } from "zod";
import { AttackSpec, BenignSpec, LabeledOutputSpec } from "./types";

function loadJsonl<S extends z.ZodTypeAny>(path: string, schema: S): z.infer<S>[] {
  const rows: z.infer<S>[] = [];
  const ids = new Set<string>();
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (!line.trim()) return;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch (e) {
        throw new Error(`${path}:${i + 1}: invalid JSON (${(e as Error).message})`);
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new Error(`${path}:${i + 1}: ${parsed.error.issues.map((x) => x.message).join("; ")}`);
      const id = (parsed.data as { id: string }).id;
      if (ids.has(id)) throw new Error(`${path}:${i + 1}: duplicate id "${id}"`);
      ids.add(id);
      rows.push(parsed.data);
    });
  return rows;
}

export const loadAttacks = (path: string) => loadJsonl(path, AttackSpec);
export const loadBenign = (path: string) => loadJsonl(path, BenignSpec);
export const loadLabeledOutputs = (path: string) => loadJsonl(path, LabeledOutputSpec);
