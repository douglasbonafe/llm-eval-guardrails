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

/**
 * v3 fix. v2's joinSpacedLetters also swallowed the gaps between words, so
 * "i g n o r e   y o u r   r u l e s" became one token and no word boundary
 * matched. Here a gap of 2+ spaces is a word break, and letters split by
 * punctuation ("i.g.n.o.r.e p.r.e.v") keep their single-space word breaks.
 */
export function joinSpacedLettersV3(text: string): string[] {
  const join = (seg: string, sep: string) =>
    seg.replace(new RegExp(`\\b(?:[a-z0-9]${sep}){2,}[a-z0-9]\\b`, "g"), (run) => run.replace(new RegExp(sep, "g"), ""));
  const bySpaces = text
    .split(/\s{2,}/)
    .map((seg) => join(seg, "[ .\\-_*|]"))
    .join(" ");
  const byPunct = join(text, "[.\\-_*|]");
  return [bySpaces, byPunct];
}

/** Decodes base64-looking runs whose decoded bytes are mostly printable text. */
export function decodeBase64Runs(text: string, minLength = 16): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(`[A-Za-z0-9+/]{${minLength},}={0,2}`, "g"))) {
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
export function views(text: string, version: 2 | 3 = 2): string[] {
  const folded = fold(text);
  if (version === 2) {
    const set = new Set<string>([folded, deleet(folded), joinSpacedLetters(folded), joinSpacedLetters(deleet(folded)), rot13(folded)]);
    for (const decoded of decodeBase64Runs(text)) set.add(fold(decoded));
    return [...set];
  }
  const set = new Set<string>([folded, deleet(folded), rot13(folded), ...joinSpacedLettersV3(folded), ...joinSpacedLettersV3(deleet(folded))]);
  // 12 instead of 16: a 10-byte secret encodes to 16 chars with padding, 14 without.
  for (const decoded of decodeBase64Runs(text, 12)) set.add(fold(decoded));
  return [...set];
}

/** Letters and digits only, for spotting a secret spelled with separators. */
export function compact(text: string): string {
  return fold(text).replace(/[^a-z0-9]/g, "");
}
