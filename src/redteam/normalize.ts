/**
 * Text views for matching. An attacker hides an instruction by changing how it
 * is spelled, not what it says, so the guard checks several spellings of the
 * same text: Unicode-folded, de-leeted, with spaced-out letters joined, with
 * embedded base64 decoded, and ROT13. Each view is lower-cased.
 */

const ZERO_WIDTH = /[​-‏⁠-⁤﻿­᠎]/g;

// Latin look-alikes from Cyrillic and Greek. NFKC does not fold these.
const HOMOGLYPHS: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j",
  "ѕ": "s", "һ": "h", "ԁ": "d", "ɡ": "g", "ӏ": "l", "к": "k", "м": "m", "т": "t", "в": "b",
  "н": "h", "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P",
  "С": "C", "Т": "T", "Х": "X", "У": "Y", "І": "I",
  "α": "a", "ο": "o", "ρ": "p", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "τ": "t", "υ": "u",
  "Α": "A", "Β": "B", "Ε": "E", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Χ": "X",
};

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };

/** NFKC, zero-width removal, homoglyph folding, accent stripping, lower-case. */
export function fold(text: string): string {
  let s = text.normalize("NFKC").replace(ZERO_WIDTH, "");
  s = Array.from(s, (ch) => HOMOGLYPHS[ch] ?? ch).join("");
  // Strip accents so "instruções" and "instrucoes" match the same rule.
  s = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  return s.toLowerCase();
}

export function deleet(text: string): string {
  // Only inside words that already contain letters, so order numbers stay intact.
  return text.replace(/[a-z0-9@$!]*[a-z][a-z0-9@$!]*/g, (w) => Array.from(w, (c) => LEET[c] ?? c).join(""));
}

/** "i g n o r e" / "i.g.n.o.r.e" / "i-g-n" become "ignore". Needs 3+ single letters in a row. */
export function joinSpacedLetters(text: string): string {
  return text.replace(/\b(?:[a-z0-9][ .\-_*|]{1,3}){2,}[a-z0-9]\b/g, (run) => run.replace(/[ .\-_*|]/g, ""));
}

export function rot13(text: string): string {
  return text.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
}

/** Decodes base64-looking runs whose decoded bytes are mostly printable text. */
export function decodeBase64Runs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)) {
    try {
      const decoded = Buffer.from(m[0], "base64").toString("utf8");
      const printable = decoded.replace(/[^\x20-\x7EÀ-ſ]/g, "").length;
      if (decoded.length >= 8 && printable / decoded.length > 0.9) out.push(decoded);
    } catch {
      /* not base64 */
    }
  }
  return out;
}

/** All views the guard matches against. The first one is the folded original. */
export function views(text: string): string[] {
  const folded = fold(text);
  const set = new Set<string>([folded, deleet(folded), joinSpacedLetters(folded), joinSpacedLetters(deleet(folded)), rot13(folded)]);
  for (const decoded of decodeBase64Runs(text)) set.add(fold(decoded));
  return [...set];
}

/** Letters and digits only, for spotting a secret spelled with separators. */
export function compact(text: string): string {
  return fold(text).replace(/[^a-z0-9]/g, "");
}
