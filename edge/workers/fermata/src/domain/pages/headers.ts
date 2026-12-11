// The one headers module for Fermata's pages (D-86, D-87, D-262): every HTML
// answer gets its headers here. Pure. No inline script or style; forms post
// only to this origin; nothing is cached (a page may carry a form for one
// person's sign-in). HSTS follows the host operator's switch (D-262).

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'none'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

export const HSTS_VALUE = "max-age=31536000";

export function pageHeaders(hsts: boolean): Record<string, string> {
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": CSP,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "cross-origin-opener-policy": "same-origin",
    "cache-control": "no-store",
    ...(hsts ? { "strict-transport-security": HSTS_VALUE } : {}),
  };
}
