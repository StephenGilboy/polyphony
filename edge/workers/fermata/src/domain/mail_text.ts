// How text that an app chose is shown in a mail to the Owner. Pure. Every
// kind of Owner mail uses it (FER-0007, FER-0027), so a name is made
// harmless in one place.
import { hasControl } from "./sign_in/mail.ts";

// A dot inside a word, with the three other characters a URL parser reads as one.
const LINK_DOT = /(?<=\S)[.\u3002\uff0e\uff61](?=\S)/gu;

// Characters that draw as a double quote, and ones that draw as a single quote, so that two in a row draw as a double one:
// a name stands between two of ours. From Unicode's look-alike table (confusables.txt) and what fonts draw. The table's
// real letters (U+05D9, U+05F2, U+144A, U+16CC) stay out, because changing them would spoil ordinary names.
const DOUBLE = String.raw`"\u02ba\u02dd\u02ee\u02f6\u05f4\u1cd3\u201c-\u201f\u2033\u2034\u2036\u2037\u2057\u275d\u275e\u2e42\u3003\u301d-\u301f\uff02\u{1f676}-\u{1f678}`;
const SINGLE = String.raw`'\x60\u00b4\u02b9\u02bb-\u02be\u02c8\u02ca\u02cb\u02f4\u0384\u055a\u055b\u055d\u05f3\u07f4\u07f5\u1fbd\u1fbf\u1ffe\u2018-\u201b\u2032\u2035\u275b\u275c\u2cff\ua78b\ua78c\uff07\uff40\u{16f51}\u{16f52}\u{1e94b}`;
const DOUBLE_QUOTES = new RegExp(`[${DOUBLE}${SINGLE}]{2,}|[${DOUBLE}]`, "gu");
// What a mail app draws as nothing: between two single quotes it would leave them looking like a double one.
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * An app's own words (its name, or where it returns to) so that a mail app
 * has nothing to make a link or an address of, and so that a name can't
 * close its own quotes and go on in words that look like Fermata's. Always,
 * with no guess about what looks like a link. It changes what the mail
 * shows, never what is stored. An older name may still hold a line or
 * paragraph separator.
 */
export function unlinked(text: string): string {
  return text
    .replace(/[\u2028\u2029]/g, " ")
    .replace(UNSEEN, "")
    .replace(DOUBLE_QUOTES, "'")
    .replace(LINK_DOT, "[.]")
    .replaceAll("://", "[:]//")
    .replace(/[@\uff20\ufe6b]/g, "[at]");
}

/** Says why there are brackets, as its own paragraph: only when one of these texts has a dot in them. */
export function bracketNoteFor(texts: readonly string[]): string[] {
  const dotted = texts.some((t) => unlinked(t).includes("[.]"));
  return dotted ? ["Dots in names and addresses are in brackets, so that your mail app doesn't make them links.", ""] : [];
}

/** Text with each C0 or C1 control character turned into a space. */
export function spaced(text: string): string {
  return Array.from(text, (c) => (hasControl(c) ? " " : c)).join("");
}
