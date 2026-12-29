// A draft's link (FUG-0019, D-463). Pure: the secret and the random bytes are
// arguments.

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

/**
 * Whether Cloudflare's own rule masks `secret` in the address it adds to a
 * Worker's logs (FU-1072): at least two capitals, two small letters and two
 * digits, in 21 or more characters (a secret always has 43).
 * https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/
 */
function maskedInLogs(secret: string): boolean {
  return [/[A-Z]/g, /[a-z]/g, /[0-9]/g].every((of) => (secret.match(of) ?? []).length >= 2);
}

/**
 * A new link's secret: 256 random bits from `draw`, as base64url, drawn
 * again while Cloudflare's logs would show it. That happens to 1 in 172, so
 * it costs less than a hundredth of a bit.
 */
export function newSecret(draw: () => Uint8Array): string {
  for (;;) {
    const secret = btoa(String.fromCharCode(...draw()))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    if (maskedInLogs(secret)) return secret;
  }
}
