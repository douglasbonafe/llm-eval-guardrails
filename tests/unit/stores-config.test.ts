import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../../src/snapshot/snapshot-store";
import { MemoryVectorStore } from "../../src/vectorstore/memory";
import { TraceStore } from "../../src/trace/trace";
import { loadResponseSet, saveResponseSet } from "../../src/dataset/loader";
import { loadConfig } from "../../src/config";
import { createLLMProvider } from "../../src/providers/llm/factory";
import { createEmbeddingProvider } from "../../src/providers/embeddings/factory";
import { createVectorStore } from "../../src/vectorstore/factory";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leg-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("SnapshotStore", () => {
  it("saves and loads a snapshot by label, sanitising the file name", () => {
    const store = new SnapshotStore(join(dir, "nested"));
    const snap = { version: "model v2/rc", createdAt: "2026-01-01T00:00:00.000Z", cases: { a: { output: "x", passed: true, score: 1, confidence: 0.9 } } };
    const p = store.save(snap);
    expect(p).toBe(join(dir, "nested", "model_v2_rc.json"));
    expect(store.exists("model v2/rc")).toBe(true);
    expect(store.load("model v2/rc")).toEqual(snap);
  });

  it("returns undefined for a label that was never saved", () => {
    const store = new SnapshotStore(dir);
    expect(store.load("missing")).toBeUndefined();
    expect(store.exists("missing")).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("response sets", () => {
  it("round-trip through save and load", () => {
    const set = { name: "m", expectFail: ["b"], outputs: { a: "one", b: "two" }, judge: { a: { score: 4, reason: "ok" } } };
    const p = join(dir, "set.json");
    saveResponseSet(p, set);
    expect(loadResponseSet(p)).toEqual(set);
  });

  it("rejects a judge score outside 1-5 and names the field", () => {
    const p = join(dir, "bad.json");
    saveResponseSet(p, { name: "m", outputs: {}, judge: { a: { score: 9, reason: "" } } });
    expect(() => loadResponseSet(p)).toThrow(/judge\.a\.score/);
  });
});

describe("MemoryVectorStore", () => {
  it("returns the topK documents by cosine similarity, best first", async () => {
    const store = new MemoryVectorStore();
    await store.upsert([
      { id: "x", text: "x", embedding: [1, 0] },
      { id: "y", text: "y", embedding: [0, 1] },
      { id: "xy", text: "xy", embedding: [Math.SQRT1_2, Math.SQRT1_2] },
    ]);
    const hits = await store.search([1, 0], 2);
    expect(hits.map((h) => h.id)).toEqual(["x", "xy"]);
    expect(hits[0].score).toBeCloseTo(1, 10);
    expect(hits[1].score).toBeCloseTo(Math.SQRT1_2, 10);
  });

  it("upsert replaces a document with the same id", async () => {
    const store = new MemoryVectorStore();
    await store.upsert([{ id: "a", text: "old", embedding: [1, 0] }]);
    await store.upsert([{ id: "a", text: "new", embedding: [0, 1] }]);
    expect(store.size()).toBe(1);
    expect((await store.search([0, 1], 1))[0]).toMatchObject({ id: "a", text: "new" });
  });
});

describe("TraceStore", () => {
  it("links case, prompt, context, response and annotations under one id", () => {
    const store = new TraceStore(() => "trace-1");
    const h = store.start({ caseId: "c", prompt: [{ role: "user", content: "q" }], context: ["doc"], now: () => "T0" });
    h.setResponse("answer", "model-x");
    h.annotate("passed", true);
    expect(store.get("trace-1")).toEqual({
      traceId: "trace-1", caseId: "c", createdAt: "T0", prompt: [{ role: "user", content: "q" }],
      context: ["doc"], response: "answer", model: "model-x", annotations: { passed: true },
    });
    expect(store.all()).toHaveLength(1);
    expect(store.get("other")).toBeUndefined();
  });
});

describe("config and provider factories", () => {
  const KEYS = ["LLM_PROVIDER", "LLM_API_KEY", "LLM_BASE_URL", "ANTHROPIC_API_KEY", "EMBEDDING_PROVIDER", "EMBEDDING_API_KEY", "VECTOR_STORE",
    "PGVECTOR_URL", "QDRANT_URL", "GATE_MIN_PASS_RATE", "GATE_MIN_CONFIDENCE", "GATE_MAX_REGRESSIONS", "SNAPSHOT_DIR"];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => KEYS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; }));
  afterEach(() => KEYS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }));

  it("defaults to the offline setup and the documented gate thresholds", () => {
    const c = loadConfig();
    expect(c).toMatchObject({ llmProvider: "mock", embeddingProvider: "local", vectorStore: "memory",
      gateMinPassRate: 0.9, gateMinConfidence: 0.6, gateMaxRegressions: 0, snapshotDir: ".llm-eval/snapshots" });
    expect(createLLMProvider(c).name).toBe("mock");
    expect(createEmbeddingProvider(c).name).toBe("local");
    expect(createVectorStore(c, 256).name).toBe("memory");
  });

  it("parses numeric thresholds from strings and rejects garbage", () => {
    expect(loadConfig({ GATE_MIN_PASS_RATE: "0.75", GATE_MAX_REGRESSIONS: "2" })).toMatchObject({ gateMinPassRate: 0.75, gateMaxRegressions: 2 });
    expect(() => loadConfig({ GATE_MIN_PASS_RATE: "high" })).toThrow();
    expect(() => loadConfig({ LLM_PROVIDER: "gpt" })).toThrow();
  });

  it("refuses a real provider without its key instead of failing later at request time", () => {
    expect(() => createLLMProvider(loadConfig({ LLM_PROVIDER: "openai" }))).toThrow(/LLM_API_KEY/);
    expect(() => createLLMProvider(loadConfig({ LLM_PROVIDER: "anthropic" }))).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => createEmbeddingProvider(loadConfig({ EMBEDDING_PROVIDER: "openai" }))).toThrow(/EMBEDDING_API_KEY/);
    expect(() => createVectorStore(loadConfig({ VECTOR_STORE: "pgvector" }), 256)).toThrow(/PGVECTOR_URL/);
    expect(() => createVectorStore(loadConfig({ VECTOR_STORE: "qdrant" }), 256)).toThrow(/QDRANT_URL/);
  });

  it("labels an OpenAI-compatible provider by its base URL", () => {
    const groq = createLLMProvider(loadConfig({ LLM_PROVIDER: "openai", LLM_API_KEY: "k", LLM_BASE_URL: "https://api.groq.com/openai/v1" }));
    const deepseek = createLLMProvider(loadConfig({ LLM_PROVIDER: "openai", LLM_API_KEY: "k", LLM_BASE_URL: "https://api.deepseek.com" }));
    expect([groq.name, deepseek.name]).toEqual(["groq", "deepseek"]);
  });
});
