// A draft's link (FUG-0019, D-463). Pure: the secret is an argument.

/** How long a link works, in seconds: a day. */
export const LINK_SECS = 24 * 60 * 60;

/** How many live links one stored draft has at most; a new one ends the oldest. */
export const LINKS_PER_DRAFT = 5;

/** A link as an answer gives it: its address, and when it ends (Unix seconds). */
export type DraftLink = { readonly url: string; readonly ends: number };

/** The address of the page that `secret` opens, on the configured site. */
export function draftUrl(origin: string, secret: string): string {
  return `${origin}/draft/${secret}`;
}
