// A Pending owner grant's browser binding (FER-0007, D-34): its own
// cookie, set when the Owner approves the consent screen, Strict and only
// as long as the pending lives. Storage keeps only the value's keyed hash,
// under a label no other cookie or token uses. Pure: the shell makes the
// random value and the hash.
import { PENDING_LIFETIME_SECS } from "@polyphony/counterpoint";

export const OWNER_GRANT_COOKIE = "__Host-fermata-owner-grant";
export { PENDING_LIFETIME_SECS };

// 32 random bytes in base64url: 43 characters, the last carrying 4 bits.
const VALUE = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** The Set-Cookie value that binds a Pending owner grant to this browser. */
export function ownerGrantCookie(value: string): string {
  return `${OWNER_GRANT_COOKIE}=${value}; Max-Age=${PENDING_LIFETIME_SECS}; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** The Set-Cookie value that clears it once the pending has ended. */
export function ownerGrantCookieClear(): string {
  return `${OWNER_GRANT_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** The value from a Cookie header, or null: exactly one, well formed. */
export function ownerGrantCookieOf(cookieHeader: string | null): string | null {
  if (cookieHeader === null) return null;
  const values = cookieHeader
    .split(/;\s*/)
    .filter((p) => p.startsWith(`${OWNER_GRANT_COOKIE}=`))
    .map((p) => p.slice(OWNER_GRANT_COOKIE.length + 1));
  return values.length === 1 && VALUE.test(values[0] ?? "") ? (values[0] ?? null) : null;
}

/** What is hashed for storage: the value under its own label. */
export function ownerGrantHashInput(value: string): string {
  return `owner-grant:${value}`;
}

/** What is hashed to name a request in its own form: its stored hash under another label, so the page holds neither the cookie nor the stored hash. */
export function ownerGrantMarkInput(cookieHash: string): string {
  return `owner-grant-screen:${cookieHash}`;
}
