// SafeText (TON-0001, D-49): plain text only. Everything a visitor's model
// reads from Tonic passes these rules, so nothing in it can be markup, a
// hidden instruction or a reordered line, and nothing in it is an email
// address or phone number (D-51).
import { containsContactDetailInAnyForm } from "./net.ts";

/** Characters a line of plain text never needs: controls (C0, C1, DEL) and the line and paragraph separators. */
export const CONTROL = /[\p{Cc}\u2028\u2029]/u;

/**
 * Invisible characters: Unicode format characters (zero-width, bidi
 * overrides and isolates, BOM, tags) and variation selectors, which can
 * carry hidden text.
 */
export const FORMAT = /[\p{Cf}\ufe00-\ufe0f\u{E0100}-\u{E01EF}]/u;

/** `<` starting a tag, comment, declaration or processing instruction. */
const TAG = /<[\p{L}/!?]/u;

/** An HTML character reference: `&name;`, `&#123;` or `&#x7b;`. */
const CHARACTER_REFERENCE = /&(#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

/** Markdown link or image syntax: `](` or `![`. */
const MARKDOWN_LINK = /\]\(|!\[/;

const SURROUNDING_SPACE = /^\p{White_Space}|\p{White_Space}$/u;

/** The number of code points in `s` (how every length limit counts, as JSON Schema's maxLength does). */
export function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Why `s` is not SafeText within `max` code points, as a rule word, or null when it is. */
export function textRule(s: string, max: number): string | null {
  if (!s.isWellFormed()) return "lone_surrogate";
  if (s === "") return "empty";
  if (codePoints(s) > max) return "too_long";
  if (CONTROL.test(s)) return "control_character";
  if (FORMAT.test(s)) return "format_character";
  if (s.normalize("NFC") !== s) return "not_nfc";
  if (SURROUNDING_SPACE.test(s)) return "surrounding_space";
  if (TAG.test(s)) return "markup";
  if (CHARACTER_REFERENCE.test(s)) return "markup";
  if (MARKDOWN_LINK.test(s)) return "markup";
  if (containsContactDetailInAnyForm(s)) return "contact_detail";
  return null;
}
