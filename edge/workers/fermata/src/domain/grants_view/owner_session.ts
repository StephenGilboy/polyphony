// The Owner session's cookie (FER-0013, D-426). Pure. It is its own cookie,
// beside the Grants session's: it opens the Owner's own pages, never a
// Grant, and can't revoke or publish. How long the session works is
// Counterpoint's rule, asked by the shell.
import { sessionIdIn } from "./grants_view.ts";

export const OWNER_COOKIE = "__Host-fermata-owner";

/** The session id this request carries, or null: missing, malformed or more than one reads as none. */
export function ownerSessionIdOf(cookieHeader: string | null): string | null {
  return sessionIdIn(cookieHeader, OWNER_COOKIE);
}

/** Whether this is the Owner session's cookie and nothing beside it, `__Host-fermata-owner=<id>`: how another Worker hands it to Fermata. */
export function isOwnerCookieAlone(v: unknown): v is string {
  return typeof v === "string" && !v.includes(";") && ownerSessionIdOf(v) !== null;
}

/** Whether the request carries the cookie at all, well formed or not: only then does a sign-out clear it. */
export function carriesOwnerCookie(cookieHeader: string | null): boolean {
  return (cookieHeader ?? "").split(/;\s*/).some((p) => p.startsWith(`${OWNER_COOKIE}=`));
}

/** The Set-Cookie value of a new Owner session. No Max-Age and no Expires: it ends with the browser, and the server ends it sooner. */
export function ownerSessionCookie(id: string): string {
  return `${OWNER_COOKIE}=${id}; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** The Set-Cookie value that ends the session in the browser (sign-out). */
export function ownerSessionClear(): string {
  return `${OWNER_COOKIE}=; Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/`;
}

/** What is keyed-hashed to store a session: domain-separated from Grants sessions, links and browser tokens. */
export function ownerSessionHashInput(id: string): string {
  return `owner-session:${id}`;
}
