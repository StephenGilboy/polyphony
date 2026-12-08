// The HTML standard's autofill detail grammar (WHATWG HTML, "Autofill",
// 4.10.18.7.1), for the form audit (D-123, WCAG 1.3.5): an optional
// section-*, an optional shipping or billing, then a field name (a contact
// field may have a contact type first), then an optional webauthn; or the
// single keyword on or off. Pure.

const FIELDS = new Set([
  "name", "honorific-prefix", "given-name", "additional-name", "family-name", "honorific-suffix", "nickname",
  "username", "new-password", "current-password", "one-time-code",
  "organization-title", "organization",
  "street-address", "address-line1", "address-line2", "address-line3",
  "address-level4", "address-level3", "address-level2", "address-level1",
  "country", "country-name", "postal-code",
  "cc-name", "cc-given-name", "cc-additional-name", "cc-family-name", "cc-number",
  "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc", "cc-type",
  "transaction-currency", "transaction-amount", "language",
  "bday", "bday-day", "bday-month", "bday-year", "sex", "url", "photo",
]);

const CONTACT_FIELDS = new Set([
  "tel", "tel-country-code", "tel-national", "tel-area-code", "tel-local",
  "tel-local-prefix", "tel-local-suffix", "tel-extension", "email", "impp",
]);

const CONTACT_TYPES = new Set(["home", "work", "mobile", "fax", "pager"]);

/** True when `value` is a valid autofill detail token list. Tokens are ASCII case-insensitive. */
export function validAutocomplete(value: string): boolean {
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  if (tokens.length === 1 && /^(on|off)$/.test(tokens[0] ?? "")) return true;
  let i = 0;
  if (tokens[i]?.startsWith("section-") && (tokens[i]?.length ?? 0) > "section-".length) i++;
  if (tokens[i] === "shipping" || tokens[i] === "billing") i++;
  const t = tokens[i];
  if (t !== undefined && CONTACT_TYPES.has(t)) {
    i++;
    if (!CONTACT_FIELDS.has(tokens[i] ?? "")) return false;
  } else if (!FIELDS.has(t ?? "") && !CONTACT_FIELDS.has(t ?? "")) {
    return false;
  }
  i++;
  if (tokens[i] === "webauthn") i++;
  return i === tokens.length;
}

/** True for the single keyword that turns autofill off (any case). */
export function turnsAutofillOff(value: string): boolean {
  return /^\s*off\s*$/i.test(value);
}
