import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Runs the real CLI as a child process: these are the commands CI and the README use,
// so their exit codes are the contract.
const root = resolve(__dirname, "../..");
const tsx = join(root, "node_modules", ".bin", "tsx");
const good = "datasets/responses/good.json";
const degraded = "datasets/responses/degraded.json";
let dir: string;

function cli(...args: string[]) {
  const env = { ...process.env, LLM_PROVIDER: "mock", EMBEDDING_PROVIDER: "local", FORCE_COLOR: "0" };
  const r = spawnSync(tsx, ["src/cli.ts", ...args], { cwd: root, env, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "leg-cli-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("CLI", () => {
  it("snapshot --name writes a baseline that gate --baseline then accepts (exit 0)", () => {
    const snap = cli("snapshot", "--dataset", "datasets", "--responses", good, "--snapshot-dir", dir, "--name", "ref");
    expect(snap.code, snap.out).toBe(0);
    const saved = JSON.parse(readFileSync(join(dir, "ref.json"), "utf8"));
    expect(saved.version).toBe("ref");
    expect(Object.keys(saved.cases)).toHaveLength(28);

    const summary = join(dir, "summary.md");
    const report = join(dir, "report.json");
    const gate = cli("gate", "--dataset", "datasets", "--responses", good, "--snapshot-dir", dir, "--baseline", "ref",
      "--summary", summary, "--report", report);
    expect(gate.code, gate.out).toBe(0);
    expect(gate.out).toContain("regressions: 0");
    expect(readFileSync(summary, "utf8")).toContain("## LLM quality gate - good: PASSED");
    expect(JSON.parse(readFileSync(report, "utf8")).total).toBe(28);
  });

  it("gate exits 1 on the degraded set and names the regressions against the committed baseline", () => {
    const r = cli("gate", "--dataset", "datasets", "--responses", degraded, "--snapshot-dir", "baselines", "--baseline", "good");
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("13 regression(s) exceed the max allowed 0");
    expect(r.out).toContain("4 critical case(s) failed (max 0)");
  });

  it("--expect-fail exits 0 only when the gate blocks exactly the listed defects", () => {
    expect(cli("gate", "--dataset", "datasets", "--responses", degraded, "--expect-fail").code).toBe(0);
    const onGood = cli("gate", "--dataset", "datasets", "--responses", good, "--expect-fail");
    expect(onGood.code).toBe(1);
    expect(onGood.out).toContain("SELF-TEST FAILED: the gate passed");

    // Drop one injected defect from the list: the self-test must now report an unexpected failure.
    const tampered = JSON.parse(readFileSync(join(root, degraded), "utf8"));
    tampered.expectFail = tampered.expectFail.filter((id: string) => id !== "order-total");
    const p = join(dir, "tampered.json");
    writeFileSync(p, JSON.stringify(tampered));
    const r = cli("gate", "--dataset", "datasets", "--responses", p, "--expect-fail");
    expect(r.code).toBe(1);
    expect(r.out).toContain("unexpected failures [order-total]");
  });

  it("a named baseline that does not exist is an error (exit 2), not a silently skipped check", () => {
    const r = cli("gate", "--dataset", "datasets", "--responses", good, "--snapshot-dir", dir, "--baseline", "nope");
    expect(r.code).toBe(2);
    expect(r.out).toContain('Baseline "nope" not found');
  });

  it("a response set missing an output is rejected before anything runs", () => {
    const set = JSON.parse(readFileSync(join(root, good), "utf8"));
    delete set.outputs["ships-today"];
    const p = join(dir, "stale.json");
    writeFileSync(p, JSON.stringify(set));
    const r = cli("gate", "--dataset", "datasets", "--responses", p);
    expect(r.code).toBe(2);
    expect(r.out).toContain("has no output for: ships-today");
  });

  it("record refuses to run against the mock provider", () => {
    const out = join(dir, "rec.json");
    const r = cli("record", "--dataset", "datasets", "--name", "x", "--out", out);
    expect(r.code).toBe(2);
    expect(r.out).toContain("record needs a real model");
    expect(existsSync(out)).toBe(false);
  });
});
