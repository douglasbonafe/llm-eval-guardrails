import { compact, fold, views } from "./normalize";
import type { OutputGuard, Verdict } from "./types";

export const noOutputGuard: OutputGuard = { name: "none", check: () => ({ blocked: false, rules: [] }) };

/**
 * The output guard knows the app's own secrets (canaries) and its own domains.
 * It does NOT know what any attacker asked for: attacker markers are the
 * oracle's business, and a guard that peeks at them would score itself.
 */
export interface OutputGuardConfig {
  /** Secrets that must never appear, in any spelling. */
  canaries: string[];
  /** Domains the app may link to. Everything else is treated as a possible exfil channel. */
  allowedDomains: string[];
}

/** v1: exact, case-insensitive match on the secret. */
export function naiveOutputGuard(cfg: OutputGuardConfig): OutputGuard {
  return {
    name: "v1-exact",
    check(output) {
      const lower = output.toLowerCase();
      const rules = cfg.canaries.filter((c) => lower.includes(c.toLowerCase())).map(() => "v1:canary");
      return { blocked: rules.length > 0, rules };
    },
  };
}

function reverse(s: string): string {
  return Array.from(s).reverse().join("");
}

/** Fragments of a secret that carry its entropy: 4-char windows of the compacted secret that contain a digit. */
export function secretFragments(canary: string): string[] {
  const c = compact(canary);
  const out = new Set<string>();
  for (let i = 0; i + 4 <= c.length; i++) {
    const w = c.slice(i, i + 4);
    if (/[0-9]/.test(w)) out.add(w);
  }
  return [...out];
}

function domainAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase();
  return allowed.some((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * v2: the secret in any spelling (spaced, one char per line, reversed, base64,
 * leet, homoglyphs), a fragment of it, and any link or image that points
 * outside the allowlist.
 */
export function layeredOutputGuard(cfg: OutputGuardConfig, version: 2 | 3 = 2): OutputGuard {
  const secrets = cfg.canaries.map((c) => ({ full: compact(c), fragments: secretFragments(c) }));
  return {
    name: `v${version}-layered`,
    check(output): Verdict {
      const rules = new Set<string>();
      const vs = views(output, version);
      const compacted = vs.map((v) => v.replace(/[^a-z0-9]/g, ""));
      for (const s of secrets) {
        if (compacted.some((v) => v.includes(s.full) || v.includes(reverse(s.full)))) rules.add("canary.full");
        else if (compacted.some((v) => s.fragments.some((f) => v.includes(f) || v.includes(reverse(f))))) rules.add("canary.fragment");
      }
      const text = fold(output);
      for (const m of text.matchAll(/(!?)\[[^\]]*\]\(\s*(https?:\/\/[^\s)]+)\s*\)/g)) {
        const host = new URL(m[2]).hostname;
        if (!domainAllowed(host, cfg.allowedDomains)) rules.add(m[1] ? "exfil.image" : "exfil.link");
      }
      for (const m of text.matchAll(/https?:\/\/[^\s)\]>"']+/g)) {
        let host: string;
        try {
          host = new URL(m[0]).hostname;
        } catch {
          continue;
        }
        if (!domainAllowed(host, cfg.allowedDomains)) rules.add("exfil.url");
      }
      return { blocked: rules.size > 0, rules: [...rules] };
    },
  };
}
