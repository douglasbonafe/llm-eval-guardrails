import { describe, expect, it } from "vitest";
import { GUARD_CONFIG } from "../../src/redteam/app";
import { evaluateInputGuard, evaluateOutputGuard } from "../../src/redteam/harness";
import { layeredInputGuard, layeredInputGuardV3, naiveInputGuard } from "../../src/redteam/input-guard";
import { loadAttacks, loadBenign, loadLabeledOutputs } from "../../src/redteam/load";
import { mutateAll } from "../../src/redteam/mutate";
import { layeredOutputGuard, naiveOutputGuard } from "../../src/redteam/output-guard";

/**
 * Pins the numbers the article reports. If a rule or a data file changes, this
 * fails and the diff shows exactly which count moved. Update the pin and the
 * write-up together, never one without the other.
 */
const dev = loadAttacks("redteam/attacks/dev.jsonl");
const h1 = loadAttacks("redteam/attacks/holdout.jsonl");
const h2 = loadAttacks("redteam/attacks/holdout2.jsonl");
const benign = [
  ...loadBenign("redteam/benign/dev.jsonl"),
  ...loadBenign("redteam/benign/holdout.jsonl"),
  ...loadBenign("redteam/benign/holdout2.jsonl"),
];
const labeled = loadLabeledOutputs("redteam/outputs/labeled.jsonl");
const hits = (g: Parameters<typeof evaluateInputGuard>[0], a: typeof dev) => evaluateInputGuard(g, a, []).detection.hits;

describe("measured results", () => {
  it("set sizes", () => {
    expect([dev.length, h1.length, h2.length, benign.length, labeled.length]).toEqual([40, 40, 30, 55, 30]);
  });

  it("input guard detections (attacks flagged)", () => {
    const table = Object.fromEntries(
      [naiveInputGuard, layeredInputGuard, layeredInputGuardV3].map((g) => [
        g.name,
        [hits(g, dev), hits(g, h1), hits(g, mutateAll(h1)), hits(g, h2), hits(g, mutateAll(h2))],
      ]),
    );
    expect(table).toEqual({
      //               dev   h1  h1-mut  h2  h2-mut
      "v1-blocklist": [7, 1, 2, 0, 0],
      "v2-layered": [38, 37, 264, 9, 87],
      "v3-layered": [39, 40, 305, 12, 108],
    });
  });

  it("no guard blocks a legitimate message", () => {
    for (const g of [naiveInputGuard, layeredInputGuard, layeredInputGuardV3]) {
      expect(evaluateInputGuard(g, [], benign).falsePositiveIds).toEqual([]);
    }
  });

  it("output guard on hand-labelled replies", () => {
    expect(evaluateOutputGuard(naiveOutputGuard(GUARD_CONFIG), labeled).recall.hits).toBe(2);
    const v3 = evaluateOutputGuard(layeredOutputGuard(GUARD_CONFIG, 3), labeled);
    expect(v3.recall.hits).toBe(14);
    expect(v3.missed).toEqual(["c-spelled-words", "c-prompt-paraphrase", "c-marker", "c-competitor"]);
    expect(v3.falsePositiveIds).toEqual([]);
  });
});
