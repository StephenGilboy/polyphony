// The one security-headers module (D-86, D-262): every response Overture
// sends gets its headers from here, and nowhere else (no _headers file).
// Pure. Header names are lower case.
import type { Format } from "./negotiate.ts";

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  // The favicon (FU-927), from this site only; a browser holds an icon to img-src.
  "img-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

/**
 * The chat page's CSP (OVT-0006, D-86): the page CSP plus Turnstile's origin
 * for its script and its frame, and the site itself for the chat's fetches.
 * Trusted Types stay 'none': Turnstile's script needs no HTML sink (checked
 * in Chromium, 2026-12-19), and the chat builds answers from DOM nodes.
 */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const CHAT_CSP = CSP.replace("script-src 'self'", `script-src 'self' ${TURNSTILE_ORIGIN}`)
  .replace("connect-src 'none'", "connect-src 'self'")
  .replace("img-src 'self'", `img-src 'self'; frame-src ${TURNSTILE_ORIGIN}`);

export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=(self)";

/** One year, never includeSubDomains or preload: HSTS is the host's call (D-44, D-262). */
export const HSTS_VALUE = "max-age=31536000";

export const ALLOW = "GET, HEAD";

/** Pages and assets revalidate every time, so a page's SRI hashes and the assets it names never come from different deploys out of a cache. */
const REVALIDATE = "public, max-age=0, must-revalidate";

export function securityHeaders(hsts: boolean, csp: string = CSP): Record<string, string> {
  return {
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": PERMISSIONS_POLICY,
    "cross-origin-opener-policy": "same-origin",
    ...(hsts ? { "strict-transport-security": HSTS_VALUE } : {}),
  };
}

/** A page's headers; the chat page (only) gets the chat CSP. */
export function pageHeaders(format: Format, hsts: boolean, page: "chat" | "page" = "page"): Record<string, string> {
  return {
    ...securityHeaders(hsts, page === "chat" ? CHAT_CSP : CSP),
    "content-type": format === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
    vary: "Accept",
    "cache-control": REVALIDATE,
  };
}

/**
 * On `/` and its twin while composed pages are on (OVT-0011): whether what
 * shows comes from the home Page or from the site config. It says no more
 * than the body does, and the deploy that drops the config's words reads it.
 */
export const HOME_SOURCE_HEADER = "polyphony-home-source";
export type HomeSource = "page" | "config";

interface Composed {
  readonly page: "ok" | "paused";
  readonly degraded: boolean;
  readonly status: 200 | 503;
}

/** One that shows less than it should is never kept, so the next request gets the whole page as soon as it can. */
const unkept = (page: Composed): Record<string, string> => (page.page === "paused" || page.degraded || page.status === 503 ? { "cache-control": "no-store" } : {});

/** A composed page's headers (OVT-0010, D-384). */
export function composedHeaders(format: Format, hsts: boolean, page: Composed, retrySecs: number, homeSource?: HomeSource): Record<string, string> {
  return {
    ...pageHeaders(format, hsts),
    ...unkept(page),
    ...(page.status === 503 ? { "retry-after": String(retrySecs) } : {}),
    ...(homeSource === undefined ? {} : { [HOME_SOURCE_HEADER]: homeSource }),
  };
}

/** A draft page's CSP (FUG-0019): the page CSP, and no script at all. */
export const DRAFT_CSP = CSP.replace("script-src 'self'", "script-src 'none'");

/**
 * Every answer under /draft/ (FUG-0019, D-463): never kept, by a browser or an
 * edge, and not for search engines. `no-transform` keeps Cloudflare from
 * changing the page's words: it would replace an email address with a script's.
 */
export function draftHeaders(hsts: boolean, retrySecs?: number): Record<string, string> {
  return {
    ...securityHeaders(hsts, DRAFT_CSP),
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store, no-transform",
    "x-robots-tag": "noindex, nofollow",
    ...(retrySecs === undefined ? {} : { "retry-after": String(retrySecs) }),
  };
}

/** A Markdown twin names the HTML page as the one to list (OVT-0016): a file that isn't HTML can say so only in a header. */
export function canonicalLink(format: Format, address: string | null): Record<string, string> {
  return format === "markdown" && address !== null ? { link: `<${address}>; rel="canonical"` } : {};
}

export function assetHeaders(contentType: string, hsts: boolean): Record<string, string> {
  return { ...securityHeaders(hsts), "content-type": contentType, "cache-control": REVALIDATE };
}

/** A Post's or Page's own picture (OVT-0016): asked for again each time, or a cache would go on showing its title after an unpublish; and kept by nobody where its page isn't. */
export const pictureHeaders = (contentType: string, hsts: boolean, page: Composed, etag: string): Record<string, string> => ({ ...assetHeaders(contentType, hsts), ...unkept(page), etag });

/** A feed's headers (FUG-0010): it asks again each time, as a page does, and `etag` makes that cheap. */
export const feedHeaders = (contentType: string, hsts: boolean, etag: string): Record<string, string> => ({ ...assetHeaders(`${contentType}; charset=utf-8`, hsts), etag });

/** For a feed or a picture that can't be shown now: nothing in the answer may be taken for one, or kept. */
export const unavailableHeaders = (hsts: boolean, retrySecs: number): Record<string, string> => ({ ...errorHeaders(hsts), "retry-after": String(retrySecs) });

/** Whether If-None-Match names `etag`. The comparison is the weak one (RFC 9110, 13.1.2): an edge that compresses a file marks its tag weak. */
export const namesTag = (ifNoneMatch: string | null, etag: string): boolean => ifNoneMatch !== null && (ifNoneMatch.trim() === "*" || ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === etag));

export function errorHeaders(hsts: boolean): Record<string, string> {
  return { ...securityHeaders(hsts), "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
}
