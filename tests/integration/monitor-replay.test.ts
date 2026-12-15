import { describe, it, expect } from "vitest";
import { runProductionReplay } from "../../examples/lib/production-replay";

describe("online monitor on a replayed day of traffic", () => {
  it("stays quiet before the deploy and pages on the RAG segment after it breaks 2 of 6 answers", async () => {
    const r = await runProductionReplay({ seed: 7 });
    expect(r.alerts.filter((a) => a.minutesAfterChange < 0)).toEqual([]);
    const rag = r.alerts.find((a) => a.scope === "segment:rag");
    expect(rag).toBeDefined();
    expect(rag!.minutesAfterChange).toBeLessThan(8 * 60);
    // The page points at the new prompt version and at real failing traces.
    expect(rag!.promptVersions).toEqual(["v14"]);
    expect(rag!.exampleTraceIds.length).toBeGreaterThan(0);
    // About 5% sampled, plus the forced error samples.
    expect(r.counters.sampled).toBeGreaterThan(1100);
    expect(r.counters.sampled).toBeLessThan(1500);
  });
});
