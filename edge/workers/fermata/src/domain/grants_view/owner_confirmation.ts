// A Confirmation's address, reference and form (FER-0013, D-426). Pure. The
// reference is a random value like a session id. On its own it opens
// nothing: it counts only beside the cookie of the Owner session it was
// opened in. What a Confirmation may do is Counterpoint's rule.
import { only } from "./grants_view.ts";

export const CONFIRM_PATH = "/oauth/confirm";

/** The most bytes a confirm form may have: a reference and one code. */
export const CONFIRM_FORM_MAX = 512;

const REFERENCE = /^[A-Za-z0-9_-]{43}$/;

/** Whether this is a well-formed reference. */
export function isReference(v: unknown): v is string {
  return typeof v === "string" && REFERENCE.test(v);
}

/** The reference in the page's address, or null: missing, malformed or repeated reads as none. */
export function referenceIn(query: URLSearchParams): string | null {
  const c = only(query, "c");
  return isReference(c) ? c : null;
}

/** What a confirm form says: exactly one reference and one code and nothing else, or null. The same from Fermata's page and from any other on this site. */
export function confirmFormOf(body: string): { readonly reference: string; readonly code: string } | null {
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((k) => k !== "c" && k !== "code")) return null;
  const [reference, code] = [referenceIn(form), only(form, "code")];
  return reference === null || code === null ? null : { reference, code };
}

/** What is keyed-hashed to store one: domain-separated from sessions, links and browser tokens. */
export function confirmationHashInput(reference: string): string {
  return `owner-confirmation:${reference}`;
}

/** Where the browser goes once it is confirmed: the kind's fixed path, with the reference for the page there to use. */
export function returnTo(path: string, reference: string): string {
  return `${path}?c=${reference}`;
}
