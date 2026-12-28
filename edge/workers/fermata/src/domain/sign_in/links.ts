// Sign-in links (FER-0003 PR 2, D-240, D-266). Pure. A link is
// https://<host>/oauth/link/<token>: the token is 32 random bytes in
// unpadded base64url (43 characters), and only its keyed hash is stored.
// The browser that asked holds `__Host-fermata-sign-in`, another 32 random
// bytes; the row keeps that cookie's keyed hash, so a link works only in
// that browser (D-266). What a link's page shows is decided here, from what
// the shell read: the row (if any), its state from Counterpoint, and
// whether this request carries the asking browser's cookie.
import type { LinkState } from "@polyphony/counterpoint";
import type { ScreenKind } from "../oauth/connects.ts";

export const LINK_PREFIX = "/oauth/link/";
export const BROWSER_COOKIE = "__Host-fermata-sign-in";
/** The validated authorize query a link keeps, at most this long (migration 0004 checks it too). */
export const AUTH_QUERY_MAX = 4096;

const TOKEN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** The token in a link path, exactly as sent, or null: one segment, 43 base64url characters, nothing after it. */
export function linkTokenOf(pathname: string): string | null {
  if (!pathname.startsWith(LINK_PREFIX)) return null;
  const token = pathname.slice(LINK_PREFIX.length);
  return TOKEN.test(token) ? token : null;
}

/** The asking browser's token from a Cookie header, or null: exactly one `__Host-fermata-sign-in`, well formed. */
export function browserTokenOf(cookieHeader: string | null): string | null {
  if (cookieHeader === null) return null;
  const values = cookieHeader
    .split(/;\s*/)
    .filter((p) => p.startsWith(`${BROWSER_COOKIE}=`))
    .map((p) => p.slice(BROWSER_COOKIE.length + 1));
  return values.length === 1 && TOKEN.test(values[0] ?? "") ? (values[0] ?? null) : null;
}

/**
 * The Set-Cookie value that binds a sign-in to this browser (D-266). Lax: a
 * link opened from a mail client is a top-level GET, which carries it.
 * Max-Age is the link's lifetime (D-240), so the cookie lasts as long as the
 * link it binds and no longer.
 */
export function browserCookie(token: string, linkLifetime: number): string {
  return `${BROWSER_COOKIE}=${token}; Max-Age=${Math.max(1, Math.floor(linkLifetime))}; Secure; HttpOnly; SameSite=Lax; Path=/`;
}

/** An authorize query a link may keep: a query string's text without its "?", within the bound. */
export function authQueryFits(query: string): boolean {
  return query.length > 0 && query.length <= AUTH_QUERY_MAX && /^[A-Za-z0-9_.~%&=+-]+$/.test(query);
}

/** What a link's page is. */
export type LinkView = "start-again" | "other-browser" | "used" | "expired" | "consent";

/**
 * The page a link answers with. A link matching nothing is the generic
 * start-again page. In any browser but the one that asked, every state is
 * the other-browser page for a usable link and the generic start-again page
 * otherwise, so another browser learns nothing about the sign-in. In the
 * browser that asked: used, expired, or the consent screen.
 */
export function linkView(found: { readonly state: LinkState; readonly sameBrowser: boolean } | null): LinkView {
  if (found === null) return "start-again";
  if (!found.sameBrowser) return found.state === "Usable" ? "other-browser" : "start-again";
  if (found.state === "Used") return "used";
  if (found.state === "Expired") return "expired";
  return "consent";
}

/** A POST to a link is same-origin only: an Origin equal to this origin, or none with Sec-Fetch-Site same-origin. */
export function sameOrigin(origin: string, originHeader: string | null, fetchSite: string | null): boolean {
  if (originHeader !== null) return originHeader === origin;
  return fetchSite === "same-origin";
}

/**
 * What a consent form says. An approval carries the page it came from and the
 * Scopes that page showed, each null when the form doesn't say, and the
 * Owner's code as typed, "" when there is none (FER-0026).
 */
export type ConsentAnswer = { readonly kind: "deny" } | { readonly kind: "approve"; readonly page: ScreenKind | null; readonly shown: string | null; readonly code: string };

const PAGES: readonly string[] = ["agents", "private", "plain"] satisfies ScreenKind[];
const isPage = (page: string): page is ScreenKind => PAGES.includes(page);

/**
 * The one reading of a consent form, or null when it says nothing usable: a
 * repeated field or an unknown value. Deny needs nothing else, because it
 * can only refuse. `shown` is only compared with what the request gets now
 * (`fitsScreen`): nothing is ever granted from the form.
 */
export function consentOf(form: string): ConsentAnswer | null {
  const fields = new URLSearchParams(form);
  const [decision, ...moreDecisions] = fields.getAll("decision");
  if (moreDecisions.length > 0) return null;
  if (decision === "deny") return { kind: "deny" };
  const pages = fields.getAll("page");
  const shown = fields.getAll("shown");
  const codes = fields.getAll("code");
  if (decision !== "approve" || pages.length > 1 || shown.length > 1 || codes.length > 1) return null;
  const [page = null] = pages;
  if (page !== null && !isPage(page)) return null;
  return { kind: "approve", page, shown: shown[0] ?? null, code: codes[0] ?? "" };
}

/** The Scopes a screen speaks of, as its form names them. */
export const shownScopes = (scopes: readonly string[]): string => scopes.join(" ");

/**
 * Whether an approval came from the screen that its request gets now. The
 * Owner's has to name the same kind and exactly the same Scopes: a release can
 * change the agents' set while a screen is open, and "agents" alone would then
 * give more than it showed. What the form names is only ever compared, never
 * granted. A Visitor's page lists its Scopes and names its kind alone.
 */
export function fitsScreen(answer: { readonly page: ScreenKind | null; readonly shown: string | null }, now: { readonly screen?: ScreenKind; readonly scopes: readonly string[] }): boolean {
  if (now.screen === undefined) return answer.page === "plain";
  return answer.page === now.screen && answer.shown === shownScopes(now.scopes);
}

/** What the waiting screen's form names: its screen, as `fitsScreen` compares it, and the request it was shown for. */
export interface WaitingScreen {
  readonly page: ScreenKind | null;
  readonly shown: string | null;
  readonly request: string | null;
}

/** The one reading of the waiting screen's form; a field that is missing, repeated or unknown is null, which fits no request. */
export function waitingScreenOf(fields: URLSearchParams): WaitingScreen {
  const one = (name: string): string | null => {
    const values = fields.getAll(name);
    return values.length === 1 ? (values[0] ?? null) : null;
  };
  const page = one("page");
  return { page: page !== null && isPage(page) ? page : null, shown: one("shown"), request: one("request") };
}

/**
 * Whether a code was typed on the screen of the request that waits now. The
 * cookie names the browser's newest request, and an older tab can still show
 * another, so the form names its own. The Scopes alone wouldn't do: two apps
 * can ask for the same ones.
 */
export function fitsWaiting(answer: WaitingScreen, now: { readonly request: string; readonly screen: ScreenKind; readonly scopes: readonly string[] }): boolean {
  return answer.request === now.request && fitsScreen(answer, now);
}
