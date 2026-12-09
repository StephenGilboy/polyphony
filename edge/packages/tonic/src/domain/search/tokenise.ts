// tonic.search's words (TON-0004): a query or an item's text, folded as
// link text is (fold.ts: case, accents, full-width and look-alikes), split
// into runs of letters and digits. No pattern is ever built from a query: the
// one fixed, linear character class below splits it, and matching compares
// words in a Set, so regular-expression syntax is only punctuation.
import { fold } from "../fold.ts";
import { CONTROL, FORMAT, codePoints } from "../text.ts";

/** The longest query, in code points. */
export const MAX_QUERY = 200;
/** The most words a query may have, counted as `runs` counts them. */
export const MAX_QUERY_WORDS = 10;

/**
 * Common English function words, never matched. Fixed here and in the
 * story's acceptance line; it leaves out it, go, r, c, as and us, which are
 * also skills or terms.
 */
export const FUNCTION_WORDS: readonly string[] = Object.freeze([
  "a", "an", "and", "any", "are", "at", "be", "by", "did", "do",
  "does", "for", "from", "has", "have", "he", "her", "his", "in", "is",
  "of", "on", "or", "she", "the", "their", "they", "to", "was", "with",
]);

const IGNORED: ReadonlySet<string> = new Set(FUNCTION_WORDS);

const RUN = /[\p{L}\p{N}]+/gu;

/** The maximal runs of letters and digits of `fold(s)`, in order, repeats kept. */
export function runs(s: string): string[] {
  return fold(s).match(RUN) ?? [];
}

/** The words of `s` to match: its runs, de-duplicated in first-seen order, function words dropped. */
export function words(s: string): string[] {
  return [...new Set(runs(s))].filter((w) => !IGNORED.has(w));
}

/** Why `q` is refused as a query, as a rule word, or null when it is fine. */
export function queryRule(q: string): string | null {
  if (!q.isWellFormed()) return "lone_surrogate";
  if (q === "") return "empty";
  if (codePoints(q) > MAX_QUERY) return "too_long";
  if (CONTROL.test(q)) return "control_character";
  if (FORMAT.test(q)) return "format_character";
  if (runs(q).length > MAX_QUERY_WORDS) return "too_many_words";
  return null;
}
