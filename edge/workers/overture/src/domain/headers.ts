// The one security-headers module (D-86, D-262): every response Overture
// sends gets its headers from here, and nowhere else (no _headers file).
// Pure. Header names are lower case.
import type { Format } from "./negotiate.ts";

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'none'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=(self)";

/** One year, never includeSubDomains or preload: HSTS is the host's call (D-44, D-262). */
export const HSTS_VALUE = "max-age=31536000";

export const ALLOW = "GET, HEAD";

/** Pages and assets revalidate every time, so a page's SRI hashes and the assets it names never come from different deploys out of a cache. */
const REVALIDATE = "public, max-age=0, must-revalidate";

export function securityHeaders(hsts: boolean): Record<string, string> {
  return {
    "content-security-policy": CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": PERMISSIONS_POLICY,
    "cross-origin-opener-policy": "same-origin",
    ...(hsts ? { "strict-transport-security": HSTS_VALUE } : {}),
  };
}

export function pageHeaders(format: Format, hsts: boolean): Record<string, string> {
  return {
    ...securityHeaders(hsts),
    "content-type": format === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
    vary: "Accept",
    "cache-control": REVALIDATE,
  };
}

export function assetHeaders(contentType: string, hsts: boolean): Record<string, string> {
  return { ...securityHeaders(hsts), "content-type": contentType, "cache-control": REVALIDATE };
}

export function errorHeaders(hsts: boolean): Record<string, string> {
  return { ...securityHeaders(hsts), "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
}
