// The email address and phone number net (D-51), ported from
// `arpeggio_core::pii` (FU-074) so Tonic refuses what Arpeggio refuses. A net,
// not the boundary: it catches the common forms, errs towards refusing, and
// the Owner's review before publishing is the boundary. The shared vectors in
// crates/arpeggio-core/tests/fixtures/pii_vectors.json hold the two copies
// together until FU-176 makes one.

/** The at-signs: `@`, the full-width at-sign (U+FF20) and the small at-sign (U+FE6B). */
function isAt(c: string): boolean {
  return c === "@" || c === "\uff20" || c === "\ufe6b";
}

/** Rust's `char::is_alphanumeric`, or `-`. */
function isLabelChar(c: string | undefined): boolean {
  return c !== undefined && (c === "-" || /^[\p{Alphabetic}\p{N}]$/u.test(c));
}

function isWhiteSpace(c: string): boolean {
  return /^\p{White_Space}$/u.test(c);
}

/** Whether `rest` (from `from`) starts with `label(.label)+`. */
function domainFollows(chars: readonly string[], from: number): boolean {
  let i = from;
  let labels = 0;
  for (;;) {
    const start = i;
    while (isLabelChar(chars[i])) i++;
    if (i === start) return false;
    labels++;
    if (labels >= 2) return true;
    if (chars[i] !== ".") return false;
    i++;
  }
}

/**
 * Whether `s` holds an email address: one or more non-white-space characters
 * (any script), an at-sign, a domain label of letters, digits or `-`, and at
 * least one more `.label`. So `/@name` and `@handle` pass, and
 * `name@host.example` is refused.
 */
export function containsEmailAddress(s: string): boolean {
  const chars = [...s];
  return chars.some((c, i) => {
    if (!isAt(c)) return false;
    const before = chars[i - 1];
    return before !== undefined && !isWhiteSpace(before) && domainFollows(chars, i + 1);
  });
}

function isDigit(c: string | undefined): boolean {
  if (c === undefined) return false;
  const n = c.codePointAt(0) ?? 0;
  return (n >= 0x30 && n <= 0x39) || (n >= 0xff10 && n <= 0xff19);
}

function isSeparator(c: string | undefined): boolean {
  return c === " " || c === "." || c === "-" || c === "(" || c === ")";
}

/**
 * Whether `s` holds a phone number: a run that is an optional `+`, an
 * optional `(`, then digits, where consecutive digits are separated by at
 * most two characters from space, `.`, `-`, `(` and `)`. A run is a phone
 * number when it holds at least 10 digits, or starts with `+` and holds at
 * least 8. So `(555) 123-4567` is refused, and `2019-2024` and `2024-03-15`
 * pass.
 */
export function containsPhoneNumber(s: string): boolean {
  const chars = [...s];
  let i = 0;
  while (i < chars.length) {
    const start = i;
    let j = i;
    const plus = chars[j] === "+";
    if (plus) j++;
    if (chars[j] === "(") j++;
    if (!isDigit(chars[j])) {
      i = start + 1;
      continue;
    }
    let digits = 0;
    for (;;) {
      while (isDigit(chars[j])) {
        digits++;
        j++;
      }
      let k = j;
      while (k - j < 2 && isSeparator(chars[k])) k++;
      if (k > j && isDigit(chars[k])) j = k;
      else break;
    }
    if (digits >= 10 || (plus && digits >= 8)) return true;
    i = Math.max(j, start + 1);
  }
  return false;
}

/** Whether `s` holds an email address or a phone number. */
export function containsContactDetail(s: string): boolean {
  return containsEmailAddress(s) || containsPhoneNumber(s);
}

/**
 * Whether `s` holds an email address or a phone number as written or in its
 * compatibility form: NFKC folds full-width and other compatibility forms
 * (`＠`, `．`, `５`, `－`, the ideographic space) to ASCII, and the ideographic
 * full stop, which NFKC leaves alone, reads as `.`. Kept apart from the
 * functions above so they stay a straight port of `arpeggio_core::pii`.
 */
export function containsContactDetailInAnyForm(s: string): boolean {
  return containsContactDetail(s) || containsContactDetail(s.normalize("NFKC").replace(/\u3002/gu, "."));
}
